using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Core.Email;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.Auth;

public record OAuthProfile(string Email, string? Name, string? AvatarUrl, string Provider);

/// <summary>Port of backend/src/modules/auth/auth.service.ts (bcrypt + OTP reset).</summary>
public class AuthService
{
    private const int MaxOtpAttempts = 5;

    private readonly AppDbContext _db;
    private readonly IEmailSender _email;
    private readonly IMemoryCache _cache;
    private readonly ILogger<AuthService> _logger;

    public AuthService(AppDbContext db, IEmailSender email, IMemoryCache cache, ILogger<AuthService> logger)
    {
        _db = db;
        _email = email;
        _cache = cache;
        _logger = logger;
    }

    private static string NormalizeEmail(string email) => email.Trim().ToLowerInvariant();
    private static string OtpAttemptKey(string normalizedEmail) => $"otp_fail:{normalizedEmail}";

    // ── Email/Password Registration ──────────────────────────────────────────

    public async Task<User> Register(string email, string password, string name)
    {
        var normalized = NormalizeEmail(email);
        var existing = await _db.Users.FirstOrDefaultAsync(u => u.Email.ToLower() == normalized);
        if (existing != null) throw new BadRequestException("Email already registered");

        var user = new User
        {
            Email = normalized,
            Name = name,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(password, 10),
            Provider = "email",
            IsVerified = false,
        };
        _db.Users.Add(user);
        await _db.SaveChangesAsync();

        _logger.LogInformation("[Auth] new user registered id={Id} email={Email}", user.Id, user.Email);
        return user;
    }

    // ── Email/Password Login ─────────────────────────────────────────────────

    public async Task<User> ValidatePassword(string email, string password)
    {
        var normalized = NormalizeEmail(email);
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Email.ToLower() == normalized);
        if (user == null || user.PasswordHash == null)
            throw new UnauthorizedException("Invalid credentials");

        if (!BCrypt.Net.BCrypt.Verify(password, user.PasswordHash))
            throw new UnauthorizedException("Invalid credentials");

        if (user.Role == "BANNED")
            throw new UnauthorizedException("Your account has been suspended. Contact support if you believe this is a mistake.");

        return user;
    }

    // ── Find existing user or create on first OAuth login ────────────────────

    public async Task<User> FindOrCreateUser(OAuthProfile profile)
    {
        var normalized = NormalizeEmail(profile.Email);
        var existing = await _db.Users.FirstOrDefaultAsync(u => u.Email.ToLower() == normalized);
        if (existing != null)
        {
            existing.Name = profile.Name ?? existing.Name;
            // Only fall back to the Google photo when the user has no avatar of their
            // own — never overwrite an uploaded avatar on a subsequent Google login.
            existing.AvatarUrl = string.IsNullOrWhiteSpace(existing.AvatarUrl)
                ? profile.AvatarUrl
                : existing.AvatarUrl;
            existing.IsVerified = true;
            await _db.SaveChangesAsync();
            return existing;
        }

        var user = new User
        {
            Email = normalized,
            Name = profile.Name,
            AvatarUrl = profile.AvatarUrl,
            Provider = profile.Provider,
            IsVerified = true,
        };
        _db.Users.Add(user);
        await _db.SaveChangesAsync();

        _logger.LogInformation("[Auth] new user created id={Id} email={Email}", user.Id, user.Email);
        return user;
    }

    public Task<User?> GetUserById(string id) => _db.Users.FirstOrDefaultAsync(u => u.Id == id);

    // ── Password reset (OTP-based) ───────────────────────────────────────────

    public async Task<string> RequestPasswordReset(string email)
    {
        const string genericMessage = "If an account with that email exists, a 6-digit reset code has been sent.";
        var normalized = NormalizeEmail(email);
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Email.ToLower() == normalized);

        // Always respond generically — don't leak whether the email exists
        if (user == null || user.Provider != "email") return genericMessage;

        var otp = RandomNumberGenerator.GetInt32(100000, 1000000).ToString();
        user.PasswordResetToken = BCrypt.Net.BCrypt.HashPassword(otp, 10);
        user.PasswordResetExpiry = DateTime.UtcNow.AddMinutes(15);
        await _db.SaveChangesAsync();

        _cache.Remove(OtpAttemptKey(normalized));
        _logger.LogInformation("[Auth] password reset OTP generated for userId={Id}", user.Id);

        // Send the OTP email (console driver logs it in dev; Resend sends it in prod).
        // Failures are swallowed inside the sender so we never leak account existence.
        var (subject, html, text) = PasswordResetEmail(otp);
        await _email.SendAsync(user.Email, subject, html, text);

        return genericMessage;
    }

    private static (string Subject, string Html, string Text) PasswordResetEmail(string otp)
    {
        const string subject = "Your PrepAI password reset code";
        var text =
            $"Your PrepAI password reset code is {otp}.\n\n" +
            "It expires in 15 minutes. If you didn't request this, you can ignore this email.";
        var html =
            $"<div style=\"font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:480px;margin:auto\">" +
            $"<h2 style=\"color:#16a34a\">PrepAI password reset</h2>" +
            $"<p>Use this code to reset your password:</p>" +
            $"<p style=\"font-size:28px;font-weight:700;letter-spacing:4px;background:#f1f5f9;" +
            $"padding:12px 16px;border-radius:8px;text-align:center\">{otp}</p>" +
            $"<p style=\"color:#64748b;font-size:14px\">It expires in 15 minutes. " +
            $"If you didn't request this, you can safely ignore this email.</p></div>";
        return (subject, html, text);
    }

    // ── Change password (authenticated user) ─────────────────────────────────

    public async Task ChangePassword(string userId, string currentPassword, string newPassword)
    {
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
        if (user == null) throw new NotFoundException("User not found");

        if (user.Provider != "email" || user.PasswordHash == null)
        {
            throw new BadRequestException(
                "Password changes are only available for email accounts. Use Google account settings to update your Google password.");
        }

        if (!BCrypt.Net.BCrypt.Verify(currentPassword, user.PasswordHash))
            throw new BadRequestException("Current password is incorrect");

        user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(newPassword, 10);
        await _db.SaveChangesAsync();

        _logger.LogInformation("[Auth] password changed for userId={Id}", userId);
    }

    public async Task ResetPassword(string email, string code, string newPassword)
    {
        const string invalidCodeMsg = "Invalid or expired reset code.";
        if (string.IsNullOrWhiteSpace(email)) throw new BadRequestException("Email is required");
        if (string.IsNullOrEmpty(code) || !System.Text.RegularExpressions.Regex.IsMatch(code, @"^\d{6}$"))
            throw new BadRequestException("Enter a valid 6-digit code");

        var normalized = NormalizeEmail(email);
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Email.ToLower() == normalized);
        if (user == null || user.PasswordResetToken == null)
            throw new BadRequestException(invalidCodeMsg);

        if (user.PasswordResetExpiry != null && DateTime.UtcNow > user.PasswordResetExpiry)
        {
            user.PasswordResetToken = null;
            user.PasswordResetExpiry = null;
            await _db.SaveChangesAsync();
            throw new BadRequestException(invalidCodeMsg);
        }

        if (!BCrypt.Net.BCrypt.Verify(code, user.PasswordResetToken))
        {
            var key = OtpAttemptKey(normalized);
            var attempts = _cache.Get<int>(key) + 1;
            _cache.Set(key, attempts, TimeSpan.FromMinutes(15));
            if (attempts >= MaxOtpAttempts)
            {
                user.PasswordResetToken = null;
                user.PasswordResetExpiry = null;
                await _db.SaveChangesAsync();
                _cache.Remove(key);
                throw new BadRequestException("Too many invalid attempts. Please request a new reset code.");
            }
            throw new BadRequestException(invalidCodeMsg);
        }

        user.PasswordHash = BCrypt.Net.BCrypt.HashPassword(newPassword, 10);
        user.PasswordResetToken = null;
        user.PasswordResetExpiry = null;
        await _db.SaveChangesAsync();
        _cache.Remove(OtpAttemptKey(normalized));

        _logger.LogInformation("[Auth] password reset successful userId={Id}", user.Id);
    }
}
