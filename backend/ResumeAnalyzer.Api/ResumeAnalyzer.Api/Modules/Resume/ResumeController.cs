using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Modules.Auth;
using ResumeAnalyzer.Api.Modules.Billing;

namespace ResumeAnalyzer.Api.Modules.ResumeModule;

public class AtsScoreDto
{
    [Required] public string ResumeId { get; set; } = "";
    public string? Parser { get; set; }
}

public class TailorDto
{
    [Required] public string ResumeId { get; set; } = "";
    [Required] public string JobDescription { get; set; } = "";
}

public class EnhanceSummaryDto
{
    [Required] public string Tone { get; set; } = "";
}

public class EnhanceBulletDto
{
    [Required] public string BulletText { get; set; } = "";
    [Required] public string JobTitle { get; set; } = "";
}

public class ImproveSectionDto
{
    [Required] public string Section { get; set; } = "";
    [Required] public string Content { get; set; } = "";
}

[ApiController]
[Route("resume")]
public class ResumeController : ControllerBase
{
    public static readonly string[] AllowedUploadTypes =
    {
        "application/pdf",
    };
    public const long MaxUploadBytes = 5 * 1024 * 1024;

    private readonly ResumeService _resumeService;
    private readonly AtsService _atsService;
    private readonly TailorService _tailorService;
    private readonly ResumeDocumentService _docService;
    private readonly SessionService _sessionService;
    private readonly PlanService _plans;
    private readonly Core.AiTier _aiTier;

    public ResumeController(
        ResumeService resumeService,
        AtsService atsService,
        TailorService tailorService,
        ResumeDocumentService docService,
        SessionService sessionService,
        PlanService plans,
        Core.AiTier aiTier)
    {
        _resumeService = resumeService;
        _atsService = atsService;
        _tailorService = tailorService;
        _docService = docService;
        _sessionService = sessionService;
        _plans = plans;
        _aiTier = aiTier;
    }

    [HttpPost("upload")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    [RequestSizeLimit(MaxUploadBytes + 64 * 1024)]
    [RequestFormLimits(MultipartBodyLengthLimit = MaxUploadBytes + 64 * 1024)]
    public async Task<IActionResult> UploadResume(IFormFile? file)
    {
        await ValidatePdfUpload(file);
        var userId = HttpContext.RequiredUser().Id;
        await _plans.EnsureAndConsume(userId, UsageMetrics.ResumeAnalysis);
        _aiTier.Premium = await _plans.IsPremium(userId);
        return Ok((await _resumeService.ExtractResume(file!, userId, null)).ToResponse());
    }

    [HttpGet("mine")]
    [AuthGuard]
    public async Task<IActionResult> ListUserResumes()
    {
        var data = await _resumeService.GetUserResumes(HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Saved resumes retrieved", data });
    }

    [HttpDelete("{id}")]
    [AuthGuard]
    public async Task<IActionResult> DeleteUserResume(string id)
    {
        await _resumeService.DeleteUserResume(id, HttpContext.RequiredUser().Id, HttpContext.RequestAborted);
        return Ok(new { statusCode = 200, message = "Resume deleted" });
    }

    [HttpGet("{id}")]
    public async Task<IActionResult> GetParsedResume(string id)
    {
        var session = await _sessionService.GetSession(Request)
            ?? throw new UnauthorizedException("An active session is required");
        var resume = await _resumeService.GetParsedResume(id, session.UserId, session.Token);
        return Ok(new
        {
            statusCode = 200,
            message = "Parsed resume retrieved",
            data = new
            {
                resume.Id,
                resume.FileName,
                resume.RawText,
                resume.Name,
                resume.Email,
                resume.Phone,
                resume.Location,
                resume.Summary,
                resume.Skills,
                resume.Experience,
                resume.Education,
                resume.TotalYearsExperience,
                resume.SeniorityLevel,
                resume.CreatedAt,
            },
        });
    }

    public static async Task ValidatePdfUpload(IFormFile? file)
    {
        if (file == null || file.Length == 0 || file.Length > MaxUploadBytes)
            throw new BadRequestException("A PDF file up to 5 MB is required");

        await using var stream = file.OpenReadStream();
        var signature = new byte[5];
        var bytesRead = 0;
        while (bytesRead < signature.Length)
        {
            var read = await stream.ReadAsync(signature.AsMemory(bytesRead));
            if (read == 0) break;
            bytesRead += read;
        }

        if (bytesRead != signature.Length || !signature.AsSpan().SequenceEqual("%PDF-"u8))
            throw new BadRequestException("Unsupported file format. Upload a valid PDF document.");
    }

    [HttpPost("ats-score")]
    public async Task<IActionResult> AtsScore([FromBody] AtsScoreDto dto)
    {
        var parser = dto.Parser ?? "generic";
        if (!AtsService.Parsers.Contains(parser))
            throw new BadRequestException("parser must be one of: generic, naukri, workday, greenhouse");
        var session = await _sessionService.GetSession(Request)
            ?? throw new UnauthorizedException("An active session is required");
        var result = await _atsService.AnalyzeResume(dto.ResumeId, parser, session.UserId, session.Token);
        return Ok(new { statusCode = 200, message = "ATS analysis complete", data = result });
    }

    [HttpPost("tailor")]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> TailorResume([FromBody] TailorDto dto)
    {
        // Resume tailoring is a Pro feature.
        var session = await _sessionService.GetSession(Request);
        if (session?.UserId == null)
            throw new QuotaExceededException("Sign in and upgrade to Pro to tailor resumes.");
        await _plans.EnsurePremiumFeature(session.UserId, "Resume tailoring");
        _aiTier.Premium = await _plans.IsPremium(session.UserId);

        var result = await _tailorService.Tailor(dto.ResumeId, dto.JobDescription, session.UserId, session.Token);
        return Ok(new { statusCode = 200, message = "Resume tailored", data = result });
    }

    // ── Resume Builder endpoints (RB-1 through RB-4) ─────────────────────────
    // Route templates are literal-first, so documents/import/{resumeId} cannot
    // collide with documents/{id} (ASP.NET prefers literals over parameters).

    [HttpPost("documents/import/{resumeId}")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> ImportDocument(string resumeId)
    {
        var session = HttpContext.CurrentSession();
        var doc = await _docService.ImportFromParsedResume(resumeId, HttpContext.RequiredUser().Id, session?.Token);
        return StatusCode(201, new { statusCode = 201, message = "Document imported", data = doc });
    }

    [HttpPost("documents")]
    [AuthGuard]
    public async Task<IActionResult> CreateDocument([FromBody] CreateResumeDocumentDto dto)
    {
        var doc = await _docService.CreateDocument(HttpContext.RequiredUser().Id, dto);
        return StatusCode(201, new { statusCode = 201, message = "Document created", data = doc });
    }

    [HttpGet("documents")]
    [AuthGuard]
    public async Task<IActionResult> ListDocuments()
    {
        var docs = await _docService.ListDocuments(HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Documents retrieved", data = docs });
    }

    [HttpGet("documents/{id}")]
    [AuthGuard]
    public async Task<IActionResult> GetDocument(string id)
    {
        var doc = await _docService.GetDocument(id, HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Document retrieved", data = doc });
    }

    [HttpPatch("documents/{id}")]
    [AuthGuard]
    public async Task<IActionResult> UpdateDocument(string id, [FromBody] UpdateResumeDocumentDto dto)
    {
        var doc = await _docService.UpdateDocument(id, HttpContext.RequiredUser().Id, dto);
        return Ok(new { statusCode = 200, message = "Document updated", data = doc });
    }

    [HttpDelete("documents/{id}")]
    [AuthGuard]
    public async Task<IActionResult> DeleteDocument(string id)
    {
        await _docService.DeleteDocument(id, HttpContext.RequiredUser().Id);
        return NoContent();
    }

    [HttpGet("documents/{id}/versions")]
    [AuthGuard]
    public async Task<IActionResult> ListVersions(string id)
    {
        var versions = await _docService.ListVersions(id, HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Versions retrieved", data = versions });
    }

    [HttpPost("documents/{id}/restore/{versionId}")]
    [AuthGuard]
    public async Task<IActionResult> RestoreVersion(string id, string versionId)
    {
        var doc = await _docService.RestoreVersion(id, versionId, HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Document restored", data = doc });
    }

    [HttpPost("documents/{id}/enhance/summary")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> EnhanceSummary(string id, [FromBody] EnhanceSummaryDto dto)
    {
        var result = await _docService.EnhanceSummary(id, HttpContext.RequiredUser().Id, dto.Tone);
        return Ok(new { statusCode = 200, message = "Summary enhanced", data = result });
    }

    [HttpPost("documents/{id}/enhance/bullet")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> EnhanceBullet(string id, [FromBody] EnhanceBulletDto dto)
    {
        var result = await _docService.EnhanceBullet(id, HttpContext.RequiredUser().Id, dto.BulletText, dto.JobTitle);
        return Ok(new { statusCode = 200, message = "Bullet enhanced", data = result });
    }

    [HttpPost("documents/{id}/suggest-skills")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> SuggestSkills(string id)
    {
        var result = await _docService.SuggestSkills(id, HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Skills suggested", data = result });
    }

    [HttpPost("documents/{id}/enhance/section")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> ImproveSection(string id, [FromBody] ImproveSectionDto dto)
    {
        var result = await _docService.ImproveSection(id, HttpContext.RequiredUser().Id, dto.Section, dto.Content);
        return Ok(new { statusCode = 200, message = "Section improved", data = result });
    }

    [HttpGet("documents/{id}/ats-score")]
    [AuthGuard]
    public async Task<IActionResult> GetDocumentAtsScore(string id)
    {
        var result = await _docService.GetDocumentAtsScore(id, HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "ATS score calculated", data = result });
    }
}
