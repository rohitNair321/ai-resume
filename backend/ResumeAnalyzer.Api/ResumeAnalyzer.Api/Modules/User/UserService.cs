using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Core.Storage;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.UserModule;

public class UpdateUserDto
{
    public string? DisplayName { get; set; }
    public string? Username { get; set; }
    public string? Bio { get; set; }
    public string? Location { get; set; }
    public string? LinkedinUrl { get; set; }
    public string? GithubUrl { get; set; }
    public string? Language { get; set; }
}

/// <summary>Port of backend/src/modules/user/user.service.ts.</summary>
public class UserService
{
    private static readonly string[] AllowedLanguages = { "en", "hi", "ta", "te", "kn", "mr" };
    private static readonly string[] AllowedAvatarTypes = { "image/jpeg", "image/png", "image/webp", "image/gif" };
    private const long MaxAvatarBytes = 5 * 1024 * 1024;

    private readonly AppDbContext _db;
    private readonly IFileStorage _storage;
    private readonly ILogger<UserService> _logger;

    public UserService(AppDbContext db, IFileStorage storage, ILogger<UserService> logger)
    {
        _db = db;
        _storage = storage;
        _logger = logger;
    }

    public async Task<Data.User> FindById(string id)
    {
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == id);
        if (user == null) throw new NotFoundException("User not found");
        return user;
    }

    public async Task<Data.User> Update(string id, UpdateUserDto dto)
    {
        // Every field is optional and saved independently. Treat empty/whitespace as
        // "not provided" (null) so leaving one field blank never blocks saving another
        // and never trips validation (e.g. an empty URL is not an error, just skipped).
        static string? Norm(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
        dto.DisplayName = Norm(dto.DisplayName);
        dto.Username    = Norm(dto.Username);
        dto.Bio         = Norm(dto.Bio);
        dto.Location    = Norm(dto.Location);
        dto.LinkedinUrl = Norm(dto.LinkedinUrl);
        dto.GithubUrl   = Norm(dto.GithubUrl);
        dto.Language    = Norm(dto.Language);

        // Validation matching the Nest DTO decorators (only runs on provided values)
        if (dto.DisplayName is { Length: > 60 })
            throw new BadRequestException("displayName must be at most 60 characters");
        if (dto.Username != null)
        {
            if (dto.Username.Length < 3 || dto.Username.Length > 30)
                throw new BadRequestException("Username must be 3-30 characters");
            if (!System.Text.RegularExpressions.Regex.IsMatch(dto.Username, "^[a-z0-9_]+$",
                    System.Text.RegularExpressions.RegexOptions.IgnoreCase))
                throw new BadRequestException("Username can only contain letters, numbers and underscores");
        }
        if (dto.Bio is { Length: > 300 }) throw new BadRequestException("bio must be at most 300 characters");
        if (dto.Location is { Length: > 100 }) throw new BadRequestException("location must be at most 100 characters");
        if (dto.LinkedinUrl != null && !Uri.IsWellFormedUriString(dto.LinkedinUrl, UriKind.Absolute))
            throw new BadRequestException("linkedinUrl must be a valid URL");
        if (dto.GithubUrl != null && !Uri.IsWellFormedUriString(dto.GithubUrl, UriKind.Absolute))
            throw new BadRequestException("githubUrl must be a valid URL");
        if (dto.Language != null && !AllowedLanguages.Contains(dto.Language))
            throw new BadRequestException("language must be one of: en, hi, ta, te, kn, mr");

        if (!string.IsNullOrEmpty(dto.Username))
        {
            var existing = await _db.Users.FirstOrDefaultAsync(u => u.Username == dto.Username && u.Id != id);
            if (existing != null) throw new ConflictException("Username already taken");
        }

        var user = await FindById(id);
        if (dto.DisplayName != null) user.DisplayName = dto.DisplayName;
        if (dto.Username != null) user.Username = dto.Username;
        if (dto.Bio != null) user.Bio = dto.Bio;
        if (dto.Location != null) user.Location = dto.Location;
        if (dto.LinkedinUrl != null) user.LinkedinUrl = dto.LinkedinUrl;
        if (dto.GithubUrl != null) user.GithubUrl = dto.GithubUrl;
        if (dto.Language != null) user.Language = dto.Language;
        await _db.SaveChangesAsync();

        _logger.LogInformation("[User] updated id={Id}", id);
        return user;
    }

    public async Task<Data.User> UploadAvatar(string userId, IFormFile file)
    {
        if (!AllowedAvatarTypes.Contains(file.ContentType))
            throw new BadRequestException("Avatar must be JPEG, PNG, WebP, or GIF");
        if (file.Length > MaxAvatarBytes)
            throw new BadRequestException("Avatar must be under 5 MB");

        var ext = file.ContentType.Split('/')[1].Replace("jpeg", "jpg");
        var key = $"avatars/{userId}-{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}.{ext}";

        using var ms = new MemoryStream();
        await file.CopyToAsync(ms);

        // Store the full absolute URL the storage driver returns (local /uploads or R2)
        var avatarUrl = await _storage.SaveAsync(key, ms.ToArray(), file.ContentType);

        var user = await FindById(userId);
        user.AvatarUrl = avatarUrl;
        await _db.SaveChangesAsync();

        _logger.LogInformation("[User] avatar updated id={Id} url={Url}", userId, avatarUrl);
        return user;
    }

    // ── Phase 16.1: data export + account deletion (privacy-first) ─────────────

    /// <summary>Aggregates everything we hold for the user into one exportable object.</summary>
    public async Task<object> ExportData(string userId)
    {
        var feedbackUserId = Guid.Parse(userId);
        var user = await FindById(userId);
        var resumeIds = await _db.Resumes.Where(r => r.UserId == userId).Select(r => r.Id).ToListAsync();

        return new
        {
            exportedAt = DateTime.UtcNow,
            profile = ToPublicProfile(user),
            resumes = await _db.Resumes.AsNoTracking().Where(r => r.UserId == userId).ToListAsync(),
            chatSessions = await _db.ChatSessions.AsNoTracking().Where(c => c.UserId == userId).ToListAsync(),
            pipelineSessions = await _db.PipelineSessions.AsNoTracking().Where(p => p.UserId == userId).ToListAsync(),
            interviewSessions = await _db.InterviewSessions.AsNoTracking().Where(s => s.UserId == userId).ToListAsync(),
            gapAnalyses = await _db.GapAnalyses.AsNoTracking().Where(g => g.UserId == userId).ToListAsync(),
            gapAnswers = await _db.GapAnswers.AsNoTracking().Where(a => a.UserId == userId).ToListAsync(),
            reviewAttempts = await _db.ReviewAttempts.AsNoTracking().Where(r => r.UserId == userId).ToListAsync(),
            jobTracker = await _db.JobTrackers.AsNoTracking().Where(t => t.UserId == userId).ToListAsync(),
            outreachDrafts = await _db.OutreachDrafts.AsNoTracking().Where(o => o.UserId == userId).ToListAsync(),
            prepRoadmaps = await _db.PrepRoadmaps.AsNoTracking().Where(r => r.UserId == userId).ToListAsync(),
            resumeDocuments = await _db.ResumeDocuments.AsNoTracking().Where(d => d.UserId == userId).ToListAsync(),
            questionSets = await _db.QuestionSets.AsNoTracking()
                .Where(q => q.ResumeId != null && resumeIds.Contains(q.ResumeId)).ToListAsync(),
            feedback = await _db.Feedbacks.AsNoTracking().Where(f => f.UserId == feedbackUserId).ToListAsync(),
            usage = await _db.UsageRecords.AsNoTracking().Where(u => u.UserId == userId).ToListAsync(),
        };
    }

    /// <summary>Permanently deletes the user and every row tied to them (FK-safe order, atomic).</summary>
    public async Task DeleteAccount(string userId)
    {
        var feedbackUserId = Guid.Parse(userId);
        var resumeIds = await _db.Resumes.Where(r => r.UserId == userId).Select(r => r.Id).ToListAsync();

        await using var tx = await _db.Database.BeginTransactionAsync();

        // Children before parents so FK constraints never block a delete.
        await _db.GapAnswers.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.GapPracticeSessions.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.GapAnalyses.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.ReviewAttempts.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.OutreachDrafts.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.JobTrackers.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.PrepRoadmapProgresses.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.PrepRoadmaps.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.ResumeDocumentVersions
            .Where(v => _db.ResumeDocuments.Where(d => d.UserId == userId).Select(d => d.Id).Contains(v.DocumentId))
            .ExecuteDeleteAsync();
        await _db.ResumeDocuments.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.InterviewSessions.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.PipelineSessions.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.ChatSessions.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        if (resumeIds.Count > 0)
        {
            await _db.QuestionSets.Where(q => q.ResumeId != null && resumeIds.Contains(q.ResumeId)).ExecuteDeleteAsync();
            await _db.JobEvaluations.Where(j => j.ResumeId != null && resumeIds.Contains(j.ResumeId)).ExecuteDeleteAsync();
        }
        await _db.Resumes.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.Feedbacks.Where(x => x.UserId == feedbackUserId).ExecuteDeleteAsync();
        await _db.Subscriptions.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.UsageRecords.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.Sessions.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.Users.Where(u => u.Id == userId).ExecuteDeleteAsync();

        await tx.CommitAsync();
        _logger.LogInformation("[User] account deleted id={Id}", userId);
    }

    public object ToPublicProfile(Data.User user) => new
    {
        id = user.Id,
        email = user.Email,
        name = user.Name,
        displayName = user.DisplayName,
        username = user.Username,
        avatarUrl = user.AvatarUrl,
        bio = user.Bio,
        location = user.Location,
        linkedinUrl = user.LinkedinUrl,
        githubUrl = user.GithubUrl,
        language = user.Language,
        role = user.Role,
        plan = user.Plan,
        provider = user.Provider,
        createdAt = user.CreatedAt,
    };
}
