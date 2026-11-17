using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Mvc;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Modules.Auth;
using ResumeAnalyzer.Api.Modules.Billing;
using ResumeAnalyzer.Api.Modules.ResumeModule;

namespace ResumeAnalyzer.Api.Modules.Career;

public class CoverLetterDto
{
    [Required] public string ResumeId { get; set; } = "";
    [Required] public string JobDescription { get; set; } = "";
    public string? Tone { get; set; }
    public string? Language { get; set; }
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

    public CareerController(CareerService careerService, SessionService sessionService, PlanService plans, Core.AiTier aiTier)
    {
        _careerService = careerService;
        _sessionService = sessionService;
        _plans = plans;
        _aiTier = aiTier;
    }

    /// <summary>
    /// POST /career/pipeline/stream — accepts a resume file + job description
    /// and streams SSE events back as each pipeline step completes.
    /// Open with fetch() + ReadableStream, NOT EventSource (GET-only).
    /// </summary>
    [HttpPost("pipeline/stream")]
    [RequestSizeLimit(ResumeController.MaxUploadBytes + 64 * 1024)]
    [RequestFormLimits(MultipartBodyLengthLimit = ResumeController.MaxUploadBytes + 64 * 1024)]
    public async Task StreamPipeline(
        IFormFile? file,
        [FromForm(Name = "jobDescription")] string? jobDescription)
    {
        await ResumeController.ValidatePdfUpload(file);

        // Meter analyses for signed-in users (throws 402 if over the monthly limit,
        // before any SSE bytes are written). Guests are limited by question-gating.
        var session = await _sessionService.GetOrCreate(Request, Response);
        if (session?.UserId != null)
        {
            await _plans.EnsureAndConsume(session.UserId, UsageMetrics.ResumeAnalysis);
            _aiTier.Premium = await _plans.IsPremium(session.UserId);   // Premium → cloud model tier
        }

        await _careerService.FullPipelineStream(file!, jobDescription ?? "", Response,
            session?.UserId, session?.Token);
    }

    /// <summary>POST /career/pipeline — non-streaming version (backward compat / testing).</summary>
    [HttpPost("pipeline")]
    [RequestSizeLimit(ResumeController.MaxUploadBytes + 64 * 1024)]
    [RequestFormLimits(MultipartBodyLengthLimit = ResumeController.MaxUploadBytes + 64 * 1024)]
    public async Task<IActionResult> RunPipeline(
        IFormFile? file,
        [FromForm(Name = "jobDescription")] string? jobDescription)
    {
        if (file == null) throw new BadRequestException("Resume file is required");
        await ResumeController.ValidatePdfUpload(file);
        var session = await _sessionService.GetOrCreate(Request, Response)
            ?? throw new UnauthorizedException("An active session is required");
        return Ok(await _careerService.FullPipeline(file, jobDescription ?? "", session.UserId, session.Token));
    }

    [HttpPost("cover-letter")]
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
    public async Task<IActionResult> PrepPack([FromBody] PrepPackDto dto)
    {
        if (string.IsNullOrWhiteSpace(dto.TargetCompany)) throw new BadRequestException("targetCompany is required");
        var userId = HttpContext.RequiredUser().Id;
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
    public async Task<IActionResult> GeneratePersonalizedRoadmap([FromBody] GenerateRoadmapDto dto)
    {
        var data = await _careerService.GeneratePersonalizedRoadmap(
            HttpContext.RequiredUser().Id,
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
}
