using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Mvc;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Modules.Auth;
using ResumeAnalyzer.Api.Modules.Billing;

namespace ResumeAnalyzer.Api.Modules.Interview;

public class QuestionDto
{
    [Required] public List<string> Skills { get; set; } = new();
    [Range(1, QuestionDefaults.AbsoluteMax)] public int? Count { get; set; }
    public string? Difficulty { get; set; }
    public string? ResumeId { get; set; }
}

public class EvaluateAnswerDto
{
    public string Question { get; set; } = "";
    public string Answer { get; set; } = "";
}

public class ReviewCodeDto
{
    [Required] public string Question { get; set; } = "";
    [Required] public string Code { get; set; } = "";
    public string? Language { get; set; }
}

public class StartSessionDto
{
    public string? ResumeId { get; set; }
    public string? JobDescription { get; set; }
    public string? Mode { get; set; }
    public string? QuestionSetId { get; set; }
}

public class SubmitAnswerDto
{
    public int QuestionIndex { get; set; }
    public string Answer { get; set; } = "";
}

public class ReviewAttemptDto
{
    [Required] public string Question { get; set; } = "";
    public string? Skill { get; set; }
    [Required] public string Answer { get; set; } = "";
}

[ApiController]
[Route("interview")]
public class InterviewController : ControllerBase
{
    private readonly InterviewService _interviewService;
    private readonly ReviewService _reviewService;
    private readonly SessionService _sessionService;
    private readonly PlanService _plans;
    private readonly Core.AiTier _aiTier;

    public InterviewController(InterviewService interviewService, ReviewService reviewService,
        SessionService sessionService, PlanService plans, Core.AiTier aiTier)
    {
        _interviewService = interviewService;
        _reviewService = reviewService;
        _sessionService = sessionService;
        _plans = plans;
        _aiTier = aiTier;
    }

    [HttpPost("questions")]
    public async Task<IActionResult> GetQuestions([FromBody] QuestionDto body)
    {
        var result = await _interviewService.GenerateQuestions(
            body.Skills, body.Count, body.Difficulty, body.ResumeId);
        return Ok(result.ToResponse());
    }

    [HttpPost("evaluate-answer")]
    public async Task<IActionResult> EvaluateAnswer([FromBody] EvaluateAnswerDto body)
    {
        return Ok(await _interviewService.EvaluateAnswer(body.Question, body.Answer));
    }

    // Phase 14.2 — AI code review for coding-type questions (Monaco pane).
    [HttpPost("review-code")]
    public async Task<IActionResult> ReviewCode([FromBody] ReviewCodeDto body)
    {
        if (string.IsNullOrWhiteSpace(body.Code)) throw new BadRequestException("Code cannot be empty");
        var data = await _interviewService.ReviewCode(body.Question, body.Code, body.Language ?? "javascript");
        return Ok(new { statusCode = 200, message = "Code reviewed", data });
    }

    // ── Spaced repetition review queue (Phase 12.4) ──────────────────────────

    [HttpGet("review")]
    [AuthGuard]
    public async Task<IActionResult> GetReviewQueue([FromQuery] int days = 3)
    {
        var data = await _reviewService.GetReviewQueue(HttpContext.RequiredUser().Id, days);
        return Ok(new { statusCode = 200, message = "Review queue retrieved", data });
    }

    [HttpPost("review/attempt")]
    [AuthGuard]
    public async Task<IActionResult> SubmitReviewAttempt([FromBody] ReviewAttemptDto body)
    {
        if (string.IsNullOrWhiteSpace(body.Answer)) throw new BadRequestException("Answer cannot be empty");
        var data = await _reviewService.SubmitReviewAttempt(
            HttpContext.RequiredUser().Id, body.Question, body.Skill, body.Answer);
        return Ok(new { statusCode = 200, message = "Review attempt evaluated", data });
    }

    // ── Mock Interview Session Endpoints ─────────────────────────────────────

    [HttpPost("session/start")]
    public async Task<IActionResult> StartSession([FromBody] StartSessionDto body)
    {
        var session = await _sessionService.GetSession(Request);
        var userId = session?.UserId;

        // Meter mock interviews for signed-in users (402 if over the monthly limit).
        if (userId != null)
        {
            await _plans.EnsureAndConsume(userId, UsageMetrics.MockInterview);
            _aiTier.Premium = await _plans.IsPremium(userId);
        }

        var result = await _interviewService.StartSession(
            body.ResumeId, body.JobDescription, body.Mode ?? "technical", userId, body.QuestionSetId);
        return StatusCode(201, new { statusCode = 201, message = "Session started", data = result });
    }

    [HttpPost("session/{id}/answer")]
    public async Task<IActionResult> SubmitAnswer(string id, [FromBody] SubmitAnswerDto body)
    {
        var session = await _sessionService.GetSession(Request);
        var userId = session?.UserId;
        if (userId != null) _aiTier.Premium = await _plans.IsPremium(userId);

        var result = await _interviewService.SubmitSessionAnswer(id, userId, body.QuestionIndex, body.Answer);
        return Ok(new { statusCode = 200, message = "Answer submitted", data = result });
    }

    [HttpPost("session/{id}/skip")]
    public async Task<IActionResult> SkipQuestion(string id, [FromBody] SubmitAnswerDto body)
    {
        var session = await _sessionService.GetSession(Request);
        var result = await _interviewService.SkipSessionQuestion(id, session?.UserId, body.QuestionIndex);
        return Ok(new { statusCode = 200, message = "Question skipped", data = result });
    }

    [HttpPost("session/{id}/end")]
    public async Task<IActionResult> EndSession(string id)
    {
        var result = await _interviewService.EndSession(id);
        return Ok(new { statusCode = 200, message = "Session completed", data = result });
    }

    // Literal route must not be swallowed by session/{id} — ASP.NET prefers literals,
    // but "sessions" (list) is a different segment so there is no conflict.
    [HttpGet("sessions")]
    public async Task<IActionResult> GetSessions()
    {
        var session = await _sessionService.GetSession(Request);
        if (session?.UserId == null)
            return Ok(new { statusCode = 200, message = "Not authenticated", data = new List<object>() });
        var sessions = await _interviewService.GetSessions(session.UserId);
        return Ok(new { statusCode = 200, message = "Sessions fetched", data = sessions });
    }

    [HttpGet("session/{id}")]
    public async Task<IActionResult> GetSession(string id)
    {
        var result = await _interviewService.GetSession(id);
        return Ok(new { statusCode = 200, message = "Session fetched", data = result });
    }
}
