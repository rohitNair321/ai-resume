using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Mvc;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Modules.Auth;

namespace ResumeAnalyzer.Api.Modules.Job;

public class MatchJobDto
{
    [Required] public List<string> Skills { get; set; } = new();
    [Required] public string JobDescription { get; set; } = "";
    public string? ResumeId { get; set; }
}

public class SearchJobsDto
{
    public List<string>? Skills { get; set; }
    public string? ResumeSummary { get; set; }
    public string? Seniority { get; set; }
    public string? Location { get; set; }
    public double? MatchScore { get; set; }
    // legacy field — still accepted but ignored if skills + resumeSummary provided
    public string? Query { get; set; }
    public string? JobDescription { get; set; }
}

public class CreateTrackerDto
{
    [Required] public string Title { get; set; } = "";
    [Required] public string Company { get; set; } = "";
    public string? Location { get; set; }
    public string? Url { get; set; }
    public string? Description { get; set; }
    public string? Salary { get; set; }
    public string? Source { get; set; }
    public string? Priority { get; set; }
    public string? Notes { get; set; }
    public DateTime? Deadline { get; set; }
    [Range(0, 100)] public int? MatchScore { get; set; }
    public string? ScoreReason { get; set; }
    public string? ResumeId { get; set; }
}

public class UpdateTrackerDto
{
    public string? Title { get; set; }
    public string? Company { get; set; }
    public string? Location { get; set; }
    public string? Url { get; set; }
    public string? Description { get; set; }
    public string? Salary { get; set; }
    public string? Source { get; set; }
    public string? Priority { get; set; }
    public string? Notes { get; set; }
    public DateTime? Deadline { get; set; }
    [Range(0, 100)] public int? MatchScore { get; set; }
    public string? ScoreReason { get; set; }
    public string? Status { get; set; }
    public string? ResumeId { get; set; }
}

public class GenerateOutreachDto
{
    [Required] public string JobTrackerId { get; set; } = "";
    [Required] public string ResumeId { get; set; } = "";
    public string? RecipientName { get; set; }
    public string? RecipientRole { get; set; }
    [Required] public string Channel { get; set; } = "linkedin";
    [Required] public string Tone { get; set; } = "professional";
}

[ApiController]
[Route("job")]
public class JobController : ControllerBase
{
    private static readonly string[] TrackerStatuses =
        { "Saved", "Applied", "Recruiter Call", "Phone Screen", "Onsite", "Offer", "Rejected", "Withdrew" };
    private static readonly string[] Priorities = { "High", "Medium", "Low" };
    private static readonly string[] Channels = { "linkedin", "email" };
    private static readonly string[] Tones = { "professional", "casual", "startup" };

    private readonly JobService _jobService;

    public JobController(JobService jobService) => _jobService = jobService;

    // ── Job match ─────────────────────────────────────────────────────────────

    [HttpPost("match")]
    public async Task<IActionResult> MatchJob([FromBody] MatchJobDto body)
    {
        var result = await _jobService.MatchJob(body.Skills, body.JobDescription, body.ResumeId);
        return Ok(result.ToResponse());
    }

    // ── Job search (5a + 5b) ─────────────────────────────────────────────────

    [HttpPost("search")]
    public async Task<IActionResult> SearchJobs([FromBody] SearchJobsDto body)
    {
        var skills = body.Skills ?? new List<string>();
        var jd = body.JobDescription ?? body.Query ?? string.Join(" ", skills);
        var result = await _jobService.SearchJobs(
            jd, skills, body.ResumeSummary ?? "", body.Seniority ?? "mid",
            body.MatchScore ?? 0, body.Location);
        return Ok(result);
    }

    // ── Job Tracker (5c) ─────────────────────────────────────────────────────

    [HttpPost("tracker")]
    [AuthGuard]
    public async Task<IActionResult> CreateTrackerEntry([FromBody] CreateTrackerDto dto)
    {
        if (dto.Priority != null && !Priorities.Contains(dto.Priority))
            throw new BadRequestException("priority must be one of: High, Medium, Low");
        var result = await _jobService.CreateTrackerEntry(HttpContext.RequiredUser().Id, dto);
        return Ok(result);
    }

    [HttpGet("tracker")]
    [AuthGuard]
    public async Task<IActionResult> GetUserTrackerEntries([FromQuery] string? status, [FromQuery] string? priority)
    {
        return Ok(await _jobService.GetUserTrackerEntries(HttpContext.RequiredUser().Id, status, priority));
    }

    // Phase 15.1 — outcome analytics: what got callbacks (by match band + resume).
    [HttpGet("outcomes")]
    [AuthGuard]
    public async Task<IActionResult> GetOutcomes()
    {
        var data = await _jobService.GetOutcomes(HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Outcomes retrieved", data });
    }

    // Phase 15.2 — outcome-driven recommendations (optionally tailored to a match score).
    [HttpGet("recommendations")]
    [AuthGuard]
    public async Task<IActionResult> GetRecommendations([FromQuery] int? matchScore)
    {
        var data = await _jobService.GetRecommendations(HttpContext.RequiredUser().Id, matchScore);
        return Ok(new { statusCode = 200, message = "Recommendations retrieved", data });
    }

    [HttpPatch("tracker/{id}")]
    [AuthGuard]
    public async Task<IActionResult> UpdateTrackerEntry(string id, [FromBody] UpdateTrackerDto dto)
    {
        if (dto.Status != null && !TrackerStatuses.Contains(dto.Status))
            throw new BadRequestException("Invalid tracker status");
        if (dto.Priority != null && !Priorities.Contains(dto.Priority))
            throw new BadRequestException("priority must be one of: High, Medium, Low");
        return Ok(await _jobService.UpdateTrackerEntry(HttpContext.RequiredUser().Id, id, dto));
    }

    [HttpDelete("tracker/{id}")]
    [AuthGuard]
    public async Task<IActionResult> DeleteTrackerEntry(string id)
    {
        await _jobService.DeleteTrackerEntry(HttpContext.RequiredUser().Id, id);
        return Ok(new { });
    }

    // ── Outreach Drafts (5d) ─────────────────────────────────────────────────

    [HttpPost("outreach/draft")]
    [AuthGuard]
    public async Task<IActionResult> GenerateOutreachDraft([FromBody] GenerateOutreachDto dto)
    {
        if (!Channels.Contains(dto.Channel)) throw new BadRequestException("channel must be linkedin or email");
        if (!Tones.Contains(dto.Tone)) throw new BadRequestException("tone must be professional, casual, or startup");
        return Ok(await _jobService.GenerateOutreachDraft(HttpContext.RequiredUser().Id, dto));
    }

    [HttpGet("outreach/{jobTrackerId}")]
    [AuthGuard]
    public async Task<IActionResult> GetOutreachDrafts(string jobTrackerId)
    {
        return Ok(await _jobService.GetOutreachDrafts(HttpContext.RequiredUser().Id, jobTrackerId));
    }
}
