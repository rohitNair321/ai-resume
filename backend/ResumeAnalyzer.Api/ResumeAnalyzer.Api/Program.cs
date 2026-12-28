using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.Google;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.FileProviders;
using QuestPDF.Infrastructure;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Core;
using ResumeAnalyzer.Api.Core.Email;
using ResumeAnalyzer.Api.Core.Storage;
using ResumeAnalyzer.Api.Data;
using ResumeAnalyzer.Api.Integrations;
using ResumeAnalyzer.Api.Modules.Admin;
using ResumeAnalyzer.Api.Modules.Auth;
using ResumeAnalyzer.Api.Modules.Career;
using ResumeAnalyzer.Api.Modules.Chat;
using ResumeAnalyzer.Api.Modules.Gap;
using ResumeAnalyzer.Api.Modules.Interview;
using ResumeAnalyzer.Api.Modules.Job;
using ResumeAnalyzer.Api.Modules.ResumeModule;
using ResumeAnalyzer.Api.Modules.UserModule;

QuestPDF.Settings.License = LicenseType.Community;

// Store DateTime as `timestamp without time zone` and read it back as
// Kind=Unspecified — the UtcDateTimeConverter then stamps it UTC for JSON output,
// so the frontend keeps getting ISO-Z dates. Avoids Npgsql's strict Kind checks.
AppContext.SetSwitch("Npgsql.EnableLegacyTimestampBehavior", true);

var builder = WebApplication.CreateBuilder(args);

// Render (and most PaaS) inject the port to bind via the PORT env var. Locally
// the port comes from launchSettings.json (http://localhost:3000).
var port = Environment.GetEnvironmentVariable("PORT");
if (!string.IsNullOrEmpty(port))
    builder.WebHost.UseUrls($"http://0.0.0.0:{port}");

// ── Database (PostgreSQL on Supabase) ────────────────────────────────────────
// Locally: appsettings.Development.json (gitignored). Production: env var
// ConnectionStrings__Default. Accepts either a postgres:// URL (paste Supabase's
// string as-is) or an Npgsql key-value string. All tables live in schema `prepai`.
var rawConn = builder.Configuration.GetConnectionString("Default");
if (string.IsNullOrWhiteSpace(rawConn))
    throw new InvalidOperationException(
        "Database connection string missing — set ConnectionStrings__Default (env) or appsettings.Development.json");
var connectionString = ConnectionStringHelper.ToNpgsql(rawConn);
builder.Services.AddDbContext<AppDbContext>(options =>
    options
        // Keep the migrations-history table in the `prepai` schema so a manually-run
        // SQL script and the app's startup Migrate() agree on where it lives.
        .UseNpgsql(connectionString, o => o.MigrationsHistoryTable("__EFMigrationsHistory", "prepai"))
        .UseSnakeCaseNamingConvention());

// ── Controllers + JSON (camelCase is the default; dates match Prisma's ISO-Z) ─
builder.Services.AddControllers().AddJsonOptions(options =>
{
    options.JsonSerializerOptions.Converters.Add(new UtcDateTimeConverter());
});

// NestJS-style validation errors: { statusCode: 400, message: [...], error: 'Bad Request' }
builder.Services.Configure<Microsoft.AspNetCore.Mvc.ApiBehaviorOptions>(options =>
{
    options.InvalidModelStateResponseFactory = context =>
    {
        var messages = context.ModelState
            .SelectMany(kv => kv.Value?.Errors.Select(e =>
                string.IsNullOrEmpty(e.ErrorMessage) ? $"{kv.Key} is invalid" : e.ErrorMessage)
                ?? Enumerable.Empty<string>())
            .ToList();
        return new Microsoft.AspNetCore.Mvc.BadRequestObjectResult(new
        {
            statusCode = 400,
            message = messages,
            error = "Bad Request",
        });
    };
});

// ── Multipart limits (5 MB, matches the Nest FileInterceptor cap) ─────────────
builder.Services.Configure<FormOptions>(options =>
{
    options.MultipartBodyLengthLimit = 6 * 1024 * 1024;
});

// ── Forwarded headers (Render / reverse proxy client IP + HTTPS scheme) ───────
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.KnownNetworks.Clear();
    options.KnownProxies.Clear();
});

// ── Rate limiting — global 60/min; ai 12/min; auth 10/min; forgot-password 5/min ─
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;

    options.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(ctx =>
        RateLimitPartition.GetFixedWindowLimiter(
            ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions { PermitLimit = 60, Window = TimeSpan.FromMinutes(1) }));

    // Dedicated tighter bucket for LLM-backed endpoints (12/min per IP: handles 2–3 users on shared office/college Wi-Fi while blocking spam)
    options.AddPolicy("ai", ctx =>
        RateLimitPartition.GetFixedWindowLimiter(
            ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions { PermitLimit = 12, Window = TimeSpan.FromMinutes(1) }));

    options.AddPolicy("auth", ctx =>
        RateLimitPartition.GetFixedWindowLimiter(
            ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));

    options.AddPolicy("forgot", ctx =>
        RateLimitPartition.GetFixedWindowLimiter(
            ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions { PermitLimit = 5, Window = TimeSpan.FromMinutes(1) }));

    options.OnRejected = async (context, token) =>
    {
        var retrySeconds = context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter)
            ? Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds))
            : 60;
        context.HttpContext.Response.Headers.RetryAfter = retrySeconds.ToString();
        context.HttpContext.Response.ContentType = "application/json";
        await context.HttpContext.Response.WriteAsync(
            "{\"statusCode\":429,\"message\":\"You're sending requests a bit too fast — please wait a minute and try again.\",\"error\":\"Too Many Requests\"}",
            token);
    };
});

// ── Google OAuth (session upgrade handled in AuthController, not by cookies) ──
var googleClientId = builder.Configuration["Google:ClientId"];
var googleClientSecret = builder.Configuration["Google:ClientSecret"];
if (!string.IsNullOrEmpty(googleClientId) && !string.IsNullOrEmpty(googleClientSecret))
{
    builder.Services.AddAuthentication(options =>
        {
            options.DefaultScheme = "External";
        })
        .AddCookie("External", options =>
        {
            options.Cookie.Name = "prepai_external";
            options.Cookie.SameSite = SameSiteMode.Lax;
            options.ExpireTimeSpan = TimeSpan.FromMinutes(10);
        })
        .AddGoogle(GoogleDefaults.AuthenticationScheme, options =>
        {
            options.SignInScheme = "External";
            options.ClientId = googleClientId;
            options.ClientSecret = googleClientSecret;
            // Same redirect URI registered in the Google console for the NestJS app
            options.CallbackPath = "/auth/google/callback";
            options.Scope.Add("email");
            options.Scope.Add("profile");
            options.ClaimActions.MapJsonKey("picture", "picture", "url");
        });
}
else
{
    builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
        .AddCookie("External");
}

// ── HTTP clients ──────────────────────────────────────────────────────────────
builder.Services.AddHttpClient();
builder.Services.AddHttpClient("ai");
builder.Services.AddHttpClient("ollama");

// ── CORS — origin whitelist with credentials (never wildcard) ─────────────────
var corsOrigins = (builder.Configuration["App:CorsOrigins"] ?? "http://localhost:4200,http://127.0.0.1:4200")
    .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
builder.Services.AddCors(options =>
{
    options.AddDefaultPolicy(policy => policy
        .WithOrigins(corsOrigins)
        .AllowCredentials()
        .WithMethods("GET", "HEAD", "PUT", "PATCH", "POST", "DELETE", "OPTIONS")
        .WithHeaders("Content-Type", "Authorization", "Accept")
        .WithExposedHeaders("Retry-After"));
});

// ── Swagger ───────────────────────────────────────────────────────────────────
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(options =>
{
    options.SwaggerDoc("v1", new Microsoft.OpenApi.Models.OpenApiInfo
    {
        Title = "ResumeForge API",
        Description = "AI Resume Optimization Service",
        Version = "1.0",
    });
});

// ── File storage (Supabase Storage in prod; local disk fallback for offline dev) ─
var storageProvider = (builder.Configuration["Storage:Provider"] ?? "supabase").Trim();
if (storageProvider.Equals("local", StringComparison.OrdinalIgnoreCase))
    builder.Services.AddSingleton<IFileStorage, LocalFileStorage>();
else
    builder.Services.AddSingleton<IFileStorage, SupabaseStorage>();

// ── Email (Resend in prod; console-logging driver for dev) ───────────────────
var emailProvider = (builder.Configuration["Email:Provider"] ?? "console").Trim();
if (emailProvider.Equals("resend", StringComparison.OrdinalIgnoreCase))
    builder.Services.AddSingleton<IEmailSender, ResendEmailSender>();
else
    builder.Services.AddSingleton<IEmailSender, ConsoleEmailSender>();

// ── Application services ──────────────────────────────────────────────────────
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<ResumeAnalyzer.Api.Core.AiTier>();
builder.Services.AddMemoryCache();
builder.Services.AddSingleton<AiResponseCache>();   // process-wide AI response cache (Phase 13.4)
builder.Services.AddSingleton<AiProviderCircuitBreaker>(); // Sprint 2 Point #2 multi-provider 2m cooldown
builder.Services.AddSingleton<PipelineGuardService>(); // P1.8 SHA-256 dedup + dual guest quota
builder.Services.AddHostedService<GuestCleanupService>(); // P1.8 periodic orphan guest cleanup
builder.Services.AddScoped<AiService>();
// RAG (Phase 13.1): embeddings + Qdrant vector store.
// EmbeddingService is stateless → singleton (so the singleton AiResponseCache can depend on it).
builder.Services.AddSingleton<ResumeAnalyzer.Api.Core.Rag.EmbeddingService>();
builder.Services.AddScoped<ResumeAnalyzer.Api.Core.Rag.QdrantService>();
builder.Services.AddScoped<ResumeAnalyzer.Api.Core.Rag.RerankService>();   // Phase 13.6 NVIDIA reranker
builder.Services.AddScoped<ResumeAnalyzer.Api.Core.Rag.RagService>();
builder.Services.AddSingleton<NativePdfExtractor>();
builder.Services.AddScoped<SessionService>();
builder.Services.AddScoped<AuthService>();
builder.Services.AddScoped<UserService>();
builder.Services.AddScoped<ResumeService>();
builder.Services.AddScoped<AtsService>();
builder.Services.AddScoped<TailorService>();
builder.Services.AddScoped<ResumeDocumentService>();
builder.Services.AddScoped<PdfExportService>();
builder.Services.AddScoped<InterviewService>();
builder.Services.AddScoped<ReviewService>();
builder.Services.AddScoped<SkillMatchService>();
builder.Services.AddScoped<JobService>();
builder.Services.AddScoped<GapService>();
builder.Services.AddScoped<CareerService>();
builder.Services.AddScoped<ChatSessionService>();
builder.Services.AddScoped<AdminService>();
builder.Services.AddScoped<ResumeAnalyzer.Api.Modules.Billing.PlanService>();
builder.Services.AddScoped<ResumeAnalyzer.Api.Modules.Insights.InsightsService>();

var app = builder.Build();

// ── Apply EF migrations on startup (creates the `prepai` schema + tables) ────
// Opt out with Database:AutoMigrate=false. Fine for a single instance; revisit
// if we ever run multiple API replicas concurrently.
if (app.Configuration.GetValue("Database:AutoMigrate", true))
{
    using var scope = app.Services.CreateScope();
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    db.Database.Migrate();
}

// ── Pipeline ──────────────────────────────────────────────────────────────────
app.UseForwardedHeaders();                      // must run before logging, CORS, rate limiting, and OAuth
app.UseMiddleware<RequestLoggingMiddleware>();  // outermost: correlation scope wraps everything
// Register CORS before error handling & rate limiting so 4xx/429/5xx responses always carry
// Access-Control-Allow-Origin instead of being masked as opaque browser "CORS error" failures.
app.UseCors();
app.UseMiddleware<ErrorHandlingMiddleware>();

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI(options => options.RoutePrefix = "swagger");
}

// Serve uploaded files (avatars, etc.) locally only when using the local disk driver.
// In production, avatars & resumes live in Supabase Storage.
if (storageProvider.Equals("local", StringComparison.OrdinalIgnoreCase))
{
    var uploadsDir = Path.Combine(Directory.GetCurrentDirectory(), "uploads");
    Directory.CreateDirectory(uploadsDir);
    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = new PhysicalFileProvider(uploadsDir),
        RequestPath = "/uploads",
    });
}

app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();

// Unauthenticated, non-rate-limited health probe for Render / container orchestrators
app.MapGet("/health", () => Results.Ok(new
{
    status = "ok",
    timestamp = DateTime.UtcNow,
})).DisableRateLimiting();

app.MapControllers();

app.Run();
