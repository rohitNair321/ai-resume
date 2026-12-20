using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.Auth;

/// <summary>
/// Session cookie management — port of backend/src/modules/auth/session.service.ts.
/// Guest sessions (7d cookie) upgrade to authenticated (30d) on login/OAuth.
/// </summary>
public class SessionService
{
    public const string CookieName = "session_token";
    private static readonly TimeSpan GuestTtl = TimeSpan.FromDays(7);
    private static readonly TimeSpan AuthTtl = TimeSpan.FromDays(30);

    private readonly AppDbContext _db;
    private readonly ILogger<SessionService> _logger;
    private readonly bool _crossSite;
    private readonly bool _secure;

    public SessionService(AppDbContext db, IWebHostEnvironment env, IConfiguration config, ILogger<SessionService> logger)
    {
        _db = db;
        _logger = logger;
        // Cross-site cookies (frontend + API on different origins, e.g. two Render
        // URLs) need SameSite=None + Secure so the browser sends the session cookie
        // on cross-origin XHR. Defaults to production; override with App:CrossSiteCookies
        // (set to false if you deploy frontend and API on the same origin via a proxy).
        _crossSite = config.GetValue("App:CrossSiteCookies", env.IsProduction());
        _secure = _crossSite || env.IsProduction();
    }

    private static string GenerateToken()
        => Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();

    /// <summary>
    /// Reads the session token cookie-first, falling back to `Authorization: Bearer <token>`
    /// for mobile browsers (iOS Safari / iOS Chrome WebKit / Brave) that block cross-site
    /// third-party cookies on XHR across separate `.onrender.com` origins.
    /// </summary>
    public static string? ReadToken(HttpRequest req)
    {
        var cookie = req.Cookies[CookieName];
        if (!string.IsNullOrWhiteSpace(cookie)) return cookie.Trim();

        var auth = req.Headers.Authorization.ToString();
        if (auth.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
        {
            var bearer = auth["Bearer ".Length..].Trim();
            if (bearer.Length is >= 16 and <= 128) return bearer;
        }

        return null;
    }

    // ── Create a guest session and set the cookie ────────────────────────────

    public async Task<string> CreateGuestSession(HttpResponse res)
    {
        var session = new Session { Token = GenerateToken(), ExpiresAt = DateTime.UtcNow.Add(GuestTtl) };
        _db.Sessions.Add(session);
        await _db.SaveChangesAsync();

        SetCookie(res, session.Token, GuestTtl);
        _logger.LogInformation("[Session] guest created id={Id}", session.Id);
        return session.Token;
    }

    // ── Read session from cookie or Bearer fallback ──────────────────────────

    public async Task<Session?> GetSession(HttpRequest req)
    {
        var token = ReadToken(req);
        if (string.IsNullOrEmpty(token)) return null;

        return await GetSessionByToken(token);
    }

    public async Task<Session?> GetSessionByToken(string token)
    {
        if (string.IsNullOrWhiteSpace(token)) return null;

        var session = await _db.Sessions
            .Include(s => s.User)
            .FirstOrDefaultAsync(s => s.Token == token);

        if (session == null || session.ExpiresAt < DateTime.UtcNow) return null;
        return session;
    }

    public void RefreshAuthCookie(HttpResponse res, string token)
        => SetCookie(res, token, AuthTtl);

    // ── Get or create — used on every pipeline call ──────────────────────────

    public async Task<Session?> GetOrCreate(HttpRequest req, HttpResponse res)
    {
        var existing = await GetSession(req);
        if (existing != null) return existing;

        var token = await CreateGuestSession(res);
        return await _db.Sessions.Include(s => s.User).FirstOrDefaultAsync(s => s.Token == token);
    }

    // ── Upgrade guest session to authenticated user ──────────────────────────

    public async Task<string> UpgradeSession(string token, string userId, HttpResponse res)
    {
        var session = await _db.Sessions.FirstOrDefaultAsync(s => s.Token == token);
        var newToken = GenerateToken();

        // Prevent session fixation and cross-account hijack:
        // If no session exists or it already belongs to a different user, mint a brand-new session.
        if (session == null || (session.UserId != null && session.UserId != userId))
        {
            var fresh = new Session
            {
                Token = newToken,
                UserId = userId,
                ExpiresAt = DateTime.UtcNow.Add(AuthTtl),
            };
            _db.Sessions.Add(fresh);
            await _db.SaveChangesAsync();

            SetCookie(res, newToken, AuthTtl);
            _logger.LogInformation("[Session] minted fresh auth session -> userId={UserId}", userId);
            return newToken;
        }

        // Rotate token in place so any pre-auth fixated cookie becomes invalid immediately.
        var oldToken = session.Token;
        session.Token = newToken;
        session.UserId = userId;
        session.ExpiresAt = DateTime.UtcNow.Add(AuthTtl);
        await _db.SaveChangesAsync();

        // Migrate every resume bound to this guest token, including uploads that did
        // not pass through a pipeline call that populated GuestResumeId. Accept the
        // session's database ID too for records created by older session-key paths.
        await _db.Resumes
            .Where(r => (r.SessionId == oldToken || r.SessionId == session.Id) && r.UserId == null)
            .ExecuteUpdateAsync(s => s.SetProperty(r => r.UserId, userId));

        // Migrate orphaned pipeline sessions
        await _db.PipelineSessions
            .Where(p => p.SessionId == oldToken && p.UserId == null)
            .ExecuteUpdateAsync(s => s.SetProperty(p => p.UserId, userId));

        // Migrate orphaned gap analyses linked to this user's migrated resumes
        var userResumeIds = await _db.Resumes.AsNoTracking()
            .Where(r => r.UserId == userId)
            .Select(r => r.Id)
            .ToListAsync();
        if (userResumeIds.Count > 0)
        {
            await _db.GapAnalyses
                .Where(g => g.UserId == null && g.ResumeId != null && userResumeIds.Contains(g.ResumeId))
                .ExecuteUpdateAsync(s => s.SetProperty(g => g.UserId, userId));
        }

        SetCookie(res, newToken, AuthTtl);
        _logger.LogInformation("[Session] upgraded + rotated token -> userId={UserId}", userId);
        return newToken;
    }

    // ── Invalidate session (logout) ──────────────────────────────────────────

    public async Task Invalidate(HttpRequest req, HttpResponse res)
    {
        var token = ReadToken(req);
        if (!string.IsNullOrEmpty(token))
        {
            await _db.Sessions.Where(s => s.Token == token).ExecuteDeleteAsync();
        }
        // Delete must carry the same attributes it was set with, or the browser
        // won't match and clear it.
        res.Cookies.Delete(CookieName, new CookieOptions
        {
            HttpOnly = true,
            Secure = _secure,
            SameSite = _crossSite ? SameSiteMode.None : SameSiteMode.Lax,
            Path = "/",
        });
    }

    // ── Mark guest metadata on session ───────────────────────────────────────

    public async Task MarkGuestPipeline(string token, string resumeId, string pipelineId)
    {
        await _db.Sessions.Where(s => s.Token == token)
            .ExecuteUpdateAsync(s => s
                .SetProperty(x => x.GuestResumeId, resumeId)
                .SetProperty(x => x.GuestPipelineId, pipelineId));
    }

    // ── Helper ───────────────────────────────────────────────────────────────

    private void SetCookie(HttpResponse res, string token, TimeSpan maxAge)
    {
        res.Cookies.Append(CookieName, token, new CookieOptions
        {
            HttpOnly = true,
            Secure = _secure,
            SameSite = _crossSite ? SameSiteMode.None : SameSiteMode.Lax,
            MaxAge = maxAge,
            Path = "/",
        });
    }
}
