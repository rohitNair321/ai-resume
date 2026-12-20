using System.ComponentModel.DataAnnotations;
using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Google;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Caching.Memory;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.Auth;

public class RegisterDto
{
    [Required, MinLength(2)] public string Name { get; set; } = "";
    [Required, EmailAddress] public string Email { get; set; } = "";
    [Required, MinLength(6)] public string Password { get; set; } = "";
}

public class LoginDto
{
    [Required, EmailAddress] public string Email { get; set; } = "";
    [Required, MinLength(6)] public string Password { get; set; } = "";
}

public class ChangePasswordDto
{
    [Required] public string CurrentPassword { get; set; } = "";
    [Required, MinLength(6)] public string NewPassword { get; set; } = "";
}

public class ForgotPasswordDto
{
    [Required, EmailAddress] public string Email { get; set; } = "";
}

public class ResetPasswordDto
{
    [Required, EmailAddress] public string Email { get; set; } = "";
    [Required] public string Code { get; set; } = "";
    [Required, MinLength(6)] public string Password { get; set; } = "";
}

public class OAuthExchangeDto
{
    [Required, MinLength(16), MaxLength(128)] public string Code { get; set; } = "";
}

[ApiController]
[Route("auth")]
public class AuthController : ControllerBase
{
    private readonly AuthService _authService;
    private readonly SessionService _sessionService;
    private readonly IConfiguration _config;
    private readonly IMemoryCache _cache;

    public AuthController(
        AuthService authService,
        SessionService sessionService,
        IConfiguration config,
        IMemoryCache cache)
    {
        _authService = authService;
        _sessionService = sessionService;
        _config = config;
        _cache = cache;
    }

    private static object FullUserShape(User user) => new
    {
        id = user.Id,
        email = user.Email,
        name = user.Name,
        displayName = user.DisplayName,
        username = user.Username,
        avatarUrl = user.AvatarUrl,
        language = user.Language,
        role = user.Role,
        plan = user.Plan,
        provider = user.Provider,
        createdAt = user.CreatedAt,
    };

    private async Task<string> UpgradeOrCreateSession(User user)
    {
        var token = SessionService.ReadToken(Request);
        if (!string.IsNullOrEmpty(token))
        {
            return await _sessionService.UpgradeSession(token, user.Id, Response);
        }
        else
        {
            var guestToken = await _sessionService.CreateGuestSession(Response);
            return await _sessionService.UpgradeSession(guestToken, user.Id, Response);
        }
    }

    // ── Email/Password Registration ──────────────────────────────────────────

    [HttpPost("register")]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> Register([FromBody] RegisterDto dto)
    {
        var user = await _authService.Register(dto.Email, dto.Password, dto.Name);
        var sessionToken = await UpgradeOrCreateSession(user);
        return StatusCode(201, new { data = new { user = FullUserShape(user), token = sessionToken }, message = "Registration successful" });
    }

    // ── Email/Password Login ─────────────────────────────────────────────────

    [HttpPost("login")]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> Login([FromBody] LoginDto dto)
    {
        var user = await _authService.ValidatePassword(dto.Email, dto.Password);
        var sessionToken = await UpgradeOrCreateSession(user);
        return Ok(new { data = new { user = FullUserShape(user), token = sessionToken }, message = "Login successful" });
    }

    // ── Google OAuth ─────────────────────────────────────────────────────────
    // GET /auth/google         → redirect to Google consent screen
    // GET /auth/google/callback → handled internally by the Google middleware
    //                             (CallbackPath), which then redirects to
    // GET /auth/google/complete → find/create user + upgrade session + redirect

    [HttpGet("google")]
    public IActionResult GoogleLogin()
    {
        return Challenge(
            new AuthenticationProperties { RedirectUri = "/auth/google/complete" },
            GoogleDefaults.AuthenticationScheme);
    }

    [HttpGet("google/complete")]
    public async Task<IActionResult> GoogleComplete()
    {
        var frontendUrl = _config["App:FrontendUrl"] ?? "http://localhost:4200";

        var result = await HttpContext.AuthenticateAsync("External");
        if (!result.Succeeded || result.Principal == null)
        {
            return Redirect($"{frontendUrl}/?auth=failed");
        }

        var email = result.Principal.FindFirstValue(ClaimTypes.Email);
        var name = result.Principal.FindFirstValue(ClaimTypes.Name);
        var picture = result.Principal.FindFirstValue("picture")
                      ?? result.Principal.FindFirstValue("urn:google:picture");

        if (string.IsNullOrEmpty(email))
        {
            return Redirect($"{frontendUrl}/?auth=failed");
        }

        var user = await _authService.FindOrCreateUser(new OAuthProfile(email, name, picture, "google"));

        var sessionToken = await UpgradeOrCreateSession(user);
        await HttpContext.SignOutAsync("External");

        // Mint a single-use 60-second exchange code so mobile browsers that drop
        // cross-site cookies (iOS Safari / iOS Chrome WebKit) can safely obtain their
        // session token over POST /auth/exchange without ever placing the token in a URL.
        var exchangeCode = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
        _cache.Set($"oauth:code:{exchangeCode}", sessionToken, TimeSpan.FromSeconds(60));

        return Redirect($"{frontendUrl}/?auth=success&code={exchangeCode}");
    }

    /// <summary>
    /// POST /auth/exchange — redeems a single-use 60-second Google OAuth exchange code
    /// for the authenticated session token + user profile (supports mobile browsers that
    /// block third-party cookies across separate frontend/API origins).
    /// </summary>
    [HttpPost("exchange")]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> ExchangeOAuthCode([FromBody] OAuthExchangeDto dto)
    {
        var key = $"oauth:code:{dto.Code.Trim()}";
        if (!_cache.TryGetValue(key, out string? sessionToken) || string.IsNullOrEmpty(sessionToken))
        {
            return Unauthorized(new { authenticated = false, message = "Login code expired or already used. Please sign in again." });
        }

        // Strict single-use: burn code immediately on first read
        _cache.Remove(key);

        var session = await _sessionService.GetSessionByToken(sessionToken);
        if (session?.User == null || string.Equals(session.User.Role, "BANNED", StringComparison.OrdinalIgnoreCase))
        {
            return Unauthorized(new { authenticated = false, message = "Session unavailable." });
        }

        _sessionService.RefreshAuthCookie(Response, sessionToken);

        return Ok(new
        {
            authenticated = true,
            token = sessionToken,
            user = FullUserShape(session.User),
        });
    }

    // ── Initialize App / Get Current Session ─────────────────────────────────

    [HttpGet("init")]
    public async Task<IActionResult> Init()
    {
        var session = await _sessionService.GetOrCreate(Request, Response);
        var isAuthenticated = session?.UserId != null;

        return Ok(new
        {
            authenticated = isAuthenticated,
            user = session?.User != null ? FullUserShape(session.User) : null,
            guestToken = !isAuthenticated ? session?.Token : null,
        });
    }

    // ── Get current session / user ───────────────────────────────────────────

    [HttpGet("me")]
    public async Task<IActionResult> Me()
    {
        var session = await _sessionService.GetSession(Request);
        if (session == null)
        {
            return StatusCode(401, new { authenticated = false, user = (object?)null });
        }

        return Ok(new
        {
            authenticated = session.UserId != null,
            user = session.User != null
                ? new
                {
                    id = session.User.Id,
                    email = session.User.Email,
                    name = session.User.Name,
                    avatarUrl = session.User.AvatarUrl,
                    role = session.User.Role,
                }
                : (object?)null,
        });
    }

    // ── Logout ───────────────────────────────────────────────────────────────

    [HttpPost("logout")]
    public async Task<IActionResult> Logout()
    {
        await _sessionService.Invalidate(Request, Response);
        return Ok(new { message = "Logout successful" });
    }

    // ── Change password (authenticated user) ─────────────────────────────────

    [HttpPost("change-password")]
    [AuthGuard]
    public async Task<IActionResult> ChangePassword([FromBody] ChangePasswordDto dto)
    {
        var user = HttpContext.RequiredUser();
        await _authService.ChangePassword(user.Id, dto.CurrentPassword, dto.NewPassword);
        return Ok(new { message = "Password changed successfully." });
    }

    // ── Forgot password ──────────────────────────────────────────────────────

    [HttpPost("forgot-password")]
    [EnableRateLimiting("forgot")]
    public async Task<IActionResult> ForgotPassword([FromBody] ForgotPasswordDto dto)
    {
        var message = await _authService.RequestPasswordReset(dto.Email);
        return Ok(new { message });
    }

    // ── Reset password ───────────────────────────────────────────────────────

    [HttpPost("reset-password")]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> ResetPassword([FromBody] ResetPasswordDto dto)
    {
        await _authService.ResetPassword(dto.Email, dto.Code, dto.Password);
        return Ok(new { message = "Password updated successfully. Please log in." });
    }
}
