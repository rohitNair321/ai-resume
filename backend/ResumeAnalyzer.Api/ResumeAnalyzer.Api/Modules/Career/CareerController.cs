using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Data;
using ResumeAnalyzer.Api.Modules.Auth;
using ResumeAnalyzer.Api.Modules.Billing;
using ResumeAnalyzer.Api.Modules.ResumeModule;
using System.ComponentModel.DataAnnotations;

namespace ResumeAnalyzer.Api.Modules.Career;

public class CoverLetterDto
{
    [Required] public string ResumeId { get; set; } = "";
    [Required] public string JobDescription { get; set; } = "";
    public string? Tone { get; set; }
    public string? Language { get; set; }
}

public class AttachJdDto
{
    [Required, MaxLength(128)] public string ResumeId { get; set; } = "";
    [Required, MinLength(15), MaxLength(15000)] public string JobDescription { get; set; } = "";
    [MaxLength(128)] public string? ChatSessionId { get; set; }
}

public class MarkProgressDto
{
    [Range(1, 4)] public int Week { get; set; }
    [Range(0, int.MaxValue)] public int TaskIndex { get; set; }
    public bool Completed { get; set; }
}

public class PrepPackDto
{
    [Required] public string TargetCompany { get; set; } = "";
    public string? Role { get; set; }
    public string? ResumeId { get; set; }
    public string? SessionId { get; set; }
}

public class CompareJdItemDto
{
    public string? Label { get; set; }
    [Required] public string JobDescription { get; set; } = "";
}

public class CompareJdsDto
{
    public string? ResumeId { get; set; }
    [Required, MinLength(1)] public List<CompareJdItemDto> Jobs { get; set; } = new();
}

public class GenerateRoadmapDto
{
    public string? ResumeId { get; set; }
    public string? SessionId { get; set; }
    public string? TargetCompany { get; set; }
    [Range(1, 5)] public int? DsaLevel { get; set; }
    [Range(1, 5)] public int? SdLevel { get; set; }
}

public class GeneratePrepPlanDto
{
    [MaxLength(128)] public string? ResumeId { get; set; }
    [MaxLength(120)] public string? TargetRole { get; set; }
    [Range(0, 40)] public int? YearsExperience { get; set; }
    [MaxLength(300)] public string? FocusSkills { get; set; }
    public bool PreviewOnly { get; set; }
}

public class ConfirmPrepPlanDayDto
{
    [Range(1, 7)] public int Day { get; set; }
    [Required, MaxLength(120)] public string Topic { get; set; } = "";
    [MaxLength(8)] public List<string>? Subtopics { get; set; }
    [MaxLength(300)] public string? Goal { get; set; }
    [Range(15, 180)] public int EstimatedMinutes { get; set; } = 60;
    [MaxLength(32)] public string? Difficulty { get; set; }
}

public class ConfirmPrepPlanDto
{
    [MaxLength(128)] public string? ResumeId { get; set; }
    [Required, MaxLength(100)] public string TargetRole { get; set; } = "";
    [MaxLength(80)] public string? Domain { get; set; }
    [MaxLength(20)] public List<string>? MatchedSkills { get; set; }
    [Required, MinLength(1), MaxLength(5)] public List<ConfirmPrepPlanDayDto> Week1 { get; set; } = new();
    [Required, MinLength(1), MaxLength(5)] public List<ConfirmPrepPlanDayDto> Week2 { get; set; } = new();
    [Required, MinLength(1), MaxLength(5)] public List<ConfirmPrepPlanDayDto> Week3 { get; set; } = new();
    [Required, MinLength(1), MaxLength(5)] public List<ConfirmPrepPlanDayDto> Week4 { get; set; } = new();
}

public class StudySheetDto
{
    [Range(1, 4)] public int Week { get; set; }
    [Range(0, 6)] public int TaskIndex { get; set; }
    public bool ForceRegenerate { get; set; } = false;
}

public class RecordQuizAttemptDto
{
    [Range(1, 4)] public int Week { get; set; }
    [Range(0, 6)] public int TaskIndex { get; set; }
    [Required, MaxLength(20)] public List<int> Selections { get; set; } = new();
    public bool TimedOut { get; set; }
}

public class AskConceptDoubtDto
{
    [Range(1, 4)] public int Week { get; set; }
    [Range(0, 6)] public int TaskIndex { get; set; }
    [Required, MaxLength(160)] public string ConceptTitle { get; set; } = "";
    [Required, MaxLength(500)] public string Question { get; set; } = "";
}

[ApiController]
[Route("career")]
public class CareerController : ControllerBase
{
    private static readonly string[] Tones = { "professional", "startup", "faang", "concise" };
    private static readonly string[] Languages = { "en", "hi", "ta", "te", "kn", "mr" };

    private readonly CareerService _careerService;
    private readonly SessionService _sessionService;
    private readonly PlanService _plans;
    private readonly Core.AiTier _aiTier;
    private readonly PipelineGuardService _guard;
    private readonly AppDbContext _db;

    public CareerController(
        CareerService careerService,
        SessionService sessionService,
        PlanService plans,
        Core.AiTier aiTier,
        PipelineGuardService guard,
        AppDbContext db)
    {
        _careerService = careerService;
        _sessionService = sessionService;
        _plans = plans;
        _aiTier = aiTier;
        _guard = guard;
        _db = db;
    }

    private string? GetClientIp()
    {
        var forwarded = Request.Headers["X-Forwarded-For"].FirstOrDefault();
        if (!string.IsNullOrWhiteSpace(forwarded))
            return forwarded.Split(',')[0].Trim();
        return HttpContext.Connection.RemoteIpAddress?.ToString();
    }

    /// <summary>
    /// POST /career/pipeline/stream — accepts either a new PDF resume file OR an existing
    /// saved `resumeId` + optional job description, streaming SSE events per step.
    /// Open with fetch() + ReadableStream, NOT EventSource (GET-only).
    /// </summary>
    [HttpPost("pipeline/stream")]
    [EnableRateLimiting("ai")]
    [RequestSizeLimit(ResumeController.MaxUploadBytes + 64 * 1024)]
    [RequestFormLimits(MultipartBodyLengthLimit = ResumeController.MaxUploadBytes + 64 * 1024)]
    public async Task StreamPipeline(
        IFormFile? file,
        [FromForm(Name = "jobDescription")] string? jobDescription,
        [FromForm(Name = "resumeId")] string? resumeId = null)
    {
        var ct = HttpContext.RequestAborted;
        var usingSavedResume = file == null && !string.IsNullOrWhiteSpace(resumeId);

        string contentHash;
        if (usingSavedResume)
        {
            contentHash = $"saved:{resumeId!.Trim()}";
        }
        else
        {
            await ResumeController.ValidatePdfUpload(file);
            // Compute SHA-256 content fingerprints (PDF bytes + whitespace-normalized JD)
            // before running any LLM calls or consuming quota (P1.8).
            await using var ms = new MemoryStream();
            await file!.CopyToAsync(ms, ct);
            contentHash = PipelineGuardService.ComputeHash(ms.ToArray());
        }
        var jdHash = PipelineGuardService.ComputeJdHash(jobDescription);

        var session = await _sessionService.GetOrCreate(Request, Response);
        var isAuth = session?.UserId != null;
        var clientIp = GetClientIp();
        var ownerScope = isAuth ? $"u:{session!.UserId}" : $"g:{session?.Token ?? clientIp ?? "anon"}";
        var ipScope = !isAuth && !string.IsNullOrWhiteSpace(clientIp) ? $"ip:{clientIp}" : null;

        if (usingSavedResume)
        {
            if (!isAuth)
                throw new UnauthorizedException("Sign in to analyze one of your saved resumes.");
            var ownsSaved = await _db.Resumes.AsNoTracking()
                .AnyAsync(r => r.Id == resumeId!.Trim() && r.UserId == session!.UserId, ct);
            if (!ownsSaved)
                throw new ForbiddenException("Saved resume not found or access denied.");
        }

        // Layer 1 (P1.8): Instant SHA-256 dedup replay — 0 LLM tokens, 0 duplicate DB rows.
        var cached = _guard.TryGetReplay(ownerScope, contentHash, jdHash)
            ?? (ipScope != null ? _guard.TryGetReplay(ipScope, contentHash, jdHash) : null);
        if (cached != null)
        {
            await _careerService.ReplayPipelineStream(cached, Response, ct);
            return;
        }

        // Layer 1b (Step B): Enforce Max 3 saved resumes for signed-in users BEFORE consuming quota
        // or starting SSE (only when uploading a brand-new PDF).
        if (isAuth && !usingSavedResume)
        {
            var savedCount = await _db.Resumes.AsNoTracking().CountAsync(r => r.UserId == session!.UserId, ct);
            if (savedCount >= ResumeService.MaxResumesPerUser)
            {
                throw new ConflictException(
                    $"You can keep up to {ResumeService.MaxResumesPerUser} saved resumes. Delete an older resume to upload a new one — or select one of your existing resumes below to analyze against a new job description.");
            }
        }

        // Layer 2 (P1.8): Enforce quotas before any SSE bytes or LLM calls begin.
        if (isAuth)
        {
            await _plans.EnsureAndConsume(session!.UserId!, UsageMetrics.ResumeAnalysis);
            _aiTier.Premium = await _plans.IsPremium(session.UserId!);   // Premium → cloud model tier
        }
        else
        {
            var since = DateTime.UtcNow.AddHours(-24);
            var existingGuestCount = !string.IsNullOrWhiteSpace(session?.Token)
                ? await _db.Resumes.AsNoTracking()
                    .CountAsync(r => r.SessionId == session.Token && r.UserId == null && r.CreatedAt >= since, ct)
                : 0;
            _guard.EnsureAndConsumeGuestQuota(session?.Token, clientIp, existingGuestCount);
        }

        await _careerService.FullPipelineStream(
            file,
            jobDescription ?? "",
            Response,
            session?.UserId,
            session?.Token,
            ct,
            onCompleted: replay =>
            {
                _guard.StoreReplay(ownerScope, contentHash, jdHash, replay);
                if (ipScope != null) _guard.StoreReplay(ipScope, contentHash, jdHash, replay);
            },
            existingResumeId: usingSavedResume ? resumeId!.Trim() : null);
    }

    /// <summary>
    /// POST /career/match-jd — upgrades an existing Resume-Only Audit by scoring it
    /// against a newly pasted Job Description without re-uploading the PDF.
    /// </summary>
    [HttpPost("match-jd")]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> MatchExistingResumeToJd([FromBody] AttachJdDto dto)
    {
        var session = await _sessionService.GetSession(Request);
        if (session == null)
            throw new UnauthorizedException("Active session required to score against a job description.");

        var isPremiumOrAdmin = false;
        if (session.UserId != null)
        {
            var userRole = session.User?.Role;
            if (string.Equals(userRole, "BANNED", StringComparison.OrdinalIgnoreCase))
                throw new ForbiddenException("Your account has been suspended.");

            var isPremium = await _plans.IsPremium(session.UserId);
            _aiTier.Premium = isPremium;
            isPremiumOrAdmin = isPremium
                || string.Equals(userRole, "ADMIN", StringComparison.OrdinalIgnoreCase)
                || string.Equals(userRole, "SUPER_ADMIN", StringComparison.OrdinalIgnoreCase);
        }

        var data = await _careerService.MatchExistingResumeToJd(
            dto.ResumeId,
            dto.JobDescription,
            dto.ChatSessionId,
            session.UserId,
            session.Token,
            isPremiumOrAdmin,
            HttpContext.RequestAborted);

        return Ok(new { statusCode = 200, message = "Job description matched", data });
    }

    [HttpPost("cover-letter")]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> GenerateCoverLetter([FromBody] CoverLetterDto dto)
    {
        var tone = dto.Tone ?? "professional";
        var language = dto.Language ?? "en";
        if (!Tones.Contains(tone)) throw new BadRequestException("tone must be one of: professional, startup, faang, concise");
        if (!Languages.Contains(language)) throw new BadRequestException("language must be one of: en, hi, ta, te, kn, mr");

        // Cover letters are a Pro feature.
        var session = await _sessionService.GetSession(Request);
        if (session?.UserId == null)
            throw new QuotaExceededException("Sign in and upgrade to Pro to generate cover letters.");
        await _plans.EnsurePremiumFeature(session.UserId, "Cover letters");
        _aiTier.Premium = await _plans.IsPremium(session.UserId);

        var text = await _careerService.GenerateCoverLetter(dto.ResumeId, dto.JobDescription, tone, language, session.UserId);
        return Ok(new { statusCode = 200, message = "Cover letter generated", data = new { text } });
    }

    /// <summary>POST /career/prep-pack — company-specific interview brief + question set (Phase 14.3).</summary>
    [HttpPost("prep-pack")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> PrepPack([FromBody] PrepPackDto dto)
    {
        if (string.IsNullOrWhiteSpace(dto.TargetCompany)) throw new BadRequestException("targetCompany is required");
        var userId = HttpContext.RequiredUser().Id;
        await _plans.EnsurePremiumFeature(userId, "Company prep pack");
        _aiTier.Premium = await _plans.IsPremium(userId);   // premium users get the cloud model tier
        var data = await _careerService.GeneratePrepPack(userId, dto.ResumeId, dto.SessionId, dto.TargetCompany.Trim(), dto.Role);
        return Ok(new { statusCode = 200, message = "Prep pack generated", data });
    }

    /// <summary>
    /// POST /career/compare-jds — scores the resume against up to 5 target JDs and returns
    /// a combined skill-gap heatmap (Phase 12.2). Pro feature.
    /// </summary>
    [HttpPost("compare-jds")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> CompareJds([FromBody] CompareJdsDto dto)
    {
        if (dto.Jobs.Count == 0) throw new BadRequestException("At least one job description is required");
        if (dto.Jobs.Count > 5) throw new BadRequestException("You can compare up to 5 job descriptions at a time");
        if (string.IsNullOrWhiteSpace(dto.ResumeId)) throw new BadRequestException("resumeId is required");
        if (dto.Jobs.Any(j => string.IsNullOrWhiteSpace(j.JobDescription)))
            throw new BadRequestException("Every job description must be non-empty");

        var userId = HttpContext.RequiredUser().Id;

        // Multi-JD comparison is a Pro feature (runs several reasoner passes).
        await _plans.EnsurePremiumFeature(userId, "Multi-JD comparison");
        _aiTier.Premium = await _plans.IsPremium(userId);

        var jobs = dto.Jobs.Select(j => (j.Label ?? "", j.JobDescription)).ToList();
        var data = await _careerService.CompareJds(userId, dto.ResumeId!, jobs);
        return Ok(new { statusCode = 200, message = "JD comparison completed", data });
    }

    /// <summary>POST /career/roadmap/generate — personalised roadmap from questionnaire answers.</summary>
    [HttpPost("roadmap/generate")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> GeneratePersonalizedRoadmap([FromBody] GenerateRoadmapDto dto)
    {
        var userId = HttpContext.RequiredUser().Id;
        await _plans.EnsurePremiumFeature(userId, "Personalized roadmap");
        _aiTier.Premium = await _plans.IsPremium(userId);
        var data = await _careerService.GeneratePersonalizedRoadmap(
            userId,
            dto.ResumeId,
            dto.SessionId,
            dto.TargetCompany,
            dto.DsaLevel ?? 3,
            dto.SdLevel ?? 3);
        return Ok(new { statusCode = 200, message = "Roadmap generated", data });
    }

    [HttpPost("roadmap/{id}/progress")]
    [AuthGuard]
    public async Task<IActionResult> MarkProgress(string id, [FromBody] MarkProgressDto dto)
    {
        await _careerService.MarkRoadmapProgress(id, HttpContext.RequiredUser().Id, dto.Week, dto.TaskIndex, dto.Completed);
        return Ok(new { statusCode = 200, message = "Progress updated" });
    }

    [HttpGet("roadmap/{id}")]
    [AuthGuard]
    public async Task<IActionResult> GetRoadmap(string id)
    {
        var data = await _careerService.GetRoadmapWithProgress(id, HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Roadmap retrieved", data });
    }

    // ── Sprint 2 Point #6: 4-Week Daily Prep Plan ─────────────────────────────

    /// <summary>GET /career/prep-plan/mine — lists user's saved 4-week prep plans + latest full plan.</summary>
    [HttpGet("prep-plan/mine")]
    [AuthGuard]
    public async Task<IActionResult> ListPrepPlans()
    {
        var userId = HttpContext.RequiredUser().Id;
        var data = await _careerService.GetUserPrepPlans(userId, HttpContext.RequestAborted);
        return Ok(new { statusCode = 200, message = "Prep plans retrieved", data });
    }

    /// <summary>POST /career/prep-plan/generate — builds a resume + YoE calibrated 4-week daily study plan (or unsaved draft when previewOnly=true).</summary>
    [HttpPost("prep-plan/generate")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> GeneratePrepPlan([FromBody] GeneratePrepPlanDto dto)
    {
        var user = HttpContext.RequiredUser();
        var isPremium = await _plans.IsPremium(user.Id);
        var isAdmin = string.Equals(user.Role, "ADMIN", StringComparison.OrdinalIgnoreCase)
            || string.Equals(user.Role, "SUPER_ADMIN", StringComparison.OrdinalIgnoreCase);
        _aiTier.Premium = isPremium;
        var data = await _careerService.GenerateFourWeekPrepPlan(
            user.Id,
            dto.ResumeId,
            dto.TargetRole,
            dto.YearsExperience,
            dto.FocusSkills,
            dto.PreviewOnly,
            isPremiumOrAdmin: isPremium || isAdmin,
            HttpContext.RequestAborted);
        return Ok(new { statusCode = 200, message = dto.PreviewOnly ? "4-week prep plan draft ready" : "4-week prep plan generated", data });
    }

    /// <summary>POST /career/prep-plan/confirm — persists a user-reviewed/edited 4-week prep plan draft.</summary>
    [HttpPost("prep-plan/confirm")]
    [AuthGuard]
    public async Task<IActionResult> ConfirmPrepPlan([FromBody] ConfirmPrepPlanDto dto)
    {
        var user = HttpContext.RequiredUser();
        var isPremium = await _plans.IsPremium(user.Id);
        var isAdmin = string.Equals(user.Role, "ADMIN", StringComparison.OrdinalIgnoreCase)
            || string.Equals(user.Role, "SUPER_ADMIN", StringComparison.OrdinalIgnoreCase);
        var data = await _careerService.ConfirmFourWeekPrepPlan(
            user.Id,
            dto,
            isPremiumOrAdmin: isPremium || isAdmin,
            HttpContext.RequestAborted);
        return Ok(new { statusCode = 200, message = "4-week prep plan confirmed", data });
    }

    /// <summary>POST /career/prep-plan/{id}/study-sheet — lazy-generates &amp; caches a 1-hour quick revision sheet for one day (supports quota-capped forceRegenerate).</summary>
    [HttpPost("prep-plan/{id}/study-sheet")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> GetStudySheet(string id, [FromBody] StudySheetDto dto)
    {
        var user = HttpContext.RequiredUser();
        var isPremium = await _plans.IsPremium(user.Id);
        var isAdmin = string.Equals(user.Role, "ADMIN", StringComparison.OrdinalIgnoreCase)
            || string.Equals(user.Role, "SUPER_ADMIN", StringComparison.OrdinalIgnoreCase);
        _aiTier.Premium = isPremium;
        var data = await _careerService.GetOrGenerateStudySheet(
            id,
            user.Id,
            dto.Week,
            dto.TaskIndex,
            dto.ForceRegenerate,
            isPremiumOrAdmin: isPremium || isAdmin,
            HttpContext.RequestAborted);
        return Ok(new { statusCode = 200, message = "Study sheet ready", data });
    }

    /// <summary>POST /career/prep-plan/{id}/day-quiz — lazy-generates &amp; caches a 10-question interviewer revision quiz for one day.</summary>
    [HttpPost("prep-plan/{id}/day-quiz")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> GetDayQuiz(string id, [FromBody] StudySheetDto dto)
    {
        var userId = HttpContext.RequiredUser().Id;
        _aiTier.Premium = await _plans.IsPremium(userId);
        var data = await _careerService.GetOrGenerateDayQuiz(
            id,
            userId,
            dto.Week,
            dto.TaskIndex,
            HttpContext.RequestAborted);
        return Ok(new { statusCode = 200, message = "Day quiz ready", data });
    }

    /// <summary>POST /career/prep-plan/{id}/day-quiz/attempt — grades selections server-side, stores rolling last-3 attempts, and marks day complete when passed (&gt;=50%).</summary>
    [HttpPost("prep-plan/{id}/day-quiz/attempt")]
    [AuthGuard]
    public async Task<IActionResult> RecordDayQuizAttempt(string id, [FromBody] RecordQuizAttemptDto dto)
    {
        var userId = HttpContext.RequiredUser().Id;
        var data = await _careerService.RecordDayQuizAttempt(
            id,
            userId,
            dto,
            HttpContext.RequestAborted);
        return Ok(new { statusCode = 200, message = "Quiz attempt recorded", data });
    }

    /// <summary>POST /career/prep-plan/{id}/doubt — lightweight quota-capped mentor clarification scoped to one concept.</summary>
    [HttpPost("prep-plan/{id}/doubt")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> AskConceptDoubt(string id, [FromBody] AskConceptDoubtDto dto)
    {
        var user = HttpContext.RequiredUser();
        var isPremium = await _plans.IsPremium(user.Id);
        var isAdmin = string.Equals(user.Role, "ADMIN", StringComparison.OrdinalIgnoreCase)
            || string.Equals(user.Role, "SUPER_ADMIN", StringComparison.OrdinalIgnoreCase);
        _aiTier.Premium = isPremium;
        var data = await _careerService.AskStudyConceptDoubt(
            id,
            user.Id,
            dto,
            isPremiumOrAdmin: isPremium || isAdmin,
            HttpContext.RequestAborted);
        return Ok(new { statusCode = 200, message = "Doubt answered", data });
    }

    /// <summary>DELETE /career/prep-plan/{id} — deletes a user's saved prep plan and its progress rows.</summary>
    [HttpDelete("prep-plan/{id}")]
    [AuthGuard]
    public async Task<IActionResult> DeletePrepPlan(string id)
    {
        await _careerService.DeletePrepPlan(id, HttpContext.RequiredUser().Id, HttpContext.RequestAborted);
        return Ok(new { statusCode = 200, message = "Prep plan deleted" });
    }
}
