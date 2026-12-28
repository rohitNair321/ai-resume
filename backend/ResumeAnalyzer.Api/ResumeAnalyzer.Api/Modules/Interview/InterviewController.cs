using System.ComponentModel.DataAnnotations;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Modules.Auth;
using ResumeAnalyzer.Api.Modules.Billing;

namespace ResumeAnalyzer.Api.Modules.Interview;

public class QuestionDto
{
    [MaxLength(100)] public List<string>? Skills { get; set; }
    [Range(1, QuestionDefaults.AbsoluteMax)] public int? Count { get; set; }
    [MaxLength(40)] public string? Difficulty { get; set; }
    [Required, MaxLength(128)] public string? ResumeId { get; set; }
}

public class EvaluateAnswerDto
{
    [Required, MaxLength(2000)] public string Question { get; set; } = "";
    [Required, MaxLength(10000)] public string Answer { get; set; } = "";
}

public class ReviewCodeDto
{
    [Required, MaxLength(2000)] public string Question { get; set; } = "";
    [Required, MaxLength(20000)] public string Code { get; set; } = "";
    [MaxLength(40)] public string? Language { get; set; }
}

public class StartSessionDto
{
    [MaxLength(128)] public string? ResumeId { get; set; }
    [MaxLength(15000)] public string? JobDescription { get; set; }
    [MaxLength(40)] public string? Mode { get; set; }
    [MaxLength(128)] public string? QuestionSetId { get; set; }
    [MaxLength(40)] public string? Language { get; set; }
    [MaxLength(160)] public string? TargetRole { get; set; }
}

public class SubmitAnswerDto
{
    public int QuestionIndex { get; set; }
    [MaxLength(20000)] public string Answer { get; set; } = "";
    public bool StrictMode { get; set; }
}

public class SubmitFollowUpDto
{
    public int QuestionIndex { get; set; }
    [Required, MaxLength(1500)] public string FollowUpQuestion { get; set; } = "";
    [Required, MaxLength(10000)] public string Answer { get; set; } = "";
}

public class SaveQuestionOptionDto
{
    [Range(0, QuestionDefaults.AbsoluteMax)] public int QuestionIndex { get; set; }
    [Range(0, 3)] public int? SelectedOptionIndex { get; set; }
}

public class ReviewAttemptDto
{
    [Required] public string Question { get; set; } = "";
    public string? Skill { get; set; }
    [Required] public string Answer { get; set; } = "";
}

public class AssessmentAnswerInputDto
{
    [Range(0, 50)] public int QuestionIndex { get; set; }
    public List<int>? SelectedOptionIndices { get; set; }
    [MaxLength(10000)] public string? TextAnswer { get; set; }
}

public class SubmitAssessmentDto
{
    [MaxLength(128)] public string? ResumeId { get; set; }
    [MaxLength(128)] public string? ChatSessionId { get; set; }
    [MaxLength(128)] public string? QuestionSetId { get; set; }
    public JsonNode? Questions { get; set; }
    [Required, MaxLength(50)] public List<AssessmentAnswerInputDto> Answers { get; set; } = new();
    [Range(0, 14400)] public int DurationSeconds { get; set; }
    [Range(0, 500)] public int TabSwitches { get; set; }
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
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> GetQuestions([FromBody] QuestionDto body)
    {
        var userId = HttpContext.RequiredUser().Id;
        _aiTier.Premium = await _plans.IsPremium(userId);
        var result = await _interviewService.GenerateQuestions(
            body.Skills, body.Count, body.Difficulty, body.ResumeId, userId: userId);
        return Ok(result.ToResponse());
    }

    [HttpPost("question-sets/{id}/answer")]
    public async Task<IActionResult> SaveQuestionOption(string id, [FromBody] SaveQuestionOptionDto body)
    {
        var session = await _sessionService.GetSession(Request)
            ?? throw new UnauthorizedException("An active session is required");
        var result = await _interviewService.SaveQuestionOption(
            id, body.QuestionIndex, body.SelectedOptionIndex, session.Id, session.Token, session.UserId);
        return Ok(new { statusCode = 200, message = "Option selection saved", data = result });
    }

    [HttpPost("evaluate-answer")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> EvaluateAnswer([FromBody] EvaluateAnswerDto body)
    {
        _aiTier.Premium = await _plans.IsPremium(HttpContext.RequiredUser().Id);
        return Ok(await _interviewService.EvaluateAnswer(body.Question, body.Answer));
    }

    // Phase 14.2 — AI code review for coding-type questions (Monaco pane).
    [HttpPost("review-code")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> ReviewCode([FromBody] ReviewCodeDto body)
    {
        _aiTier.Premium = await _plans.IsPremium(HttpContext.RequiredUser().Id);
        if (string.IsNullOrWhiteSpace(body.Code)) throw new BadRequestException("Code cannot be empty");
        var data = await _interviewService.ReviewCode(body.Question, body.Code, body.Language ?? "javascript");
        return Ok(new 
        { 
           statusCode = 200, message = "Code reviewed", data 
        });
    }

    // ── Spaced repetition review queue (Phase 12.4) ──────────────────────────

    [HttpGet("review")]
    [AuthGuard]
    public async Task<IActionResult> GetReviewQueue([FromQuery] int days = 0)
    {
        var data = await _reviewService.GetReviewQueue(HttpContext.RequiredUser().Id, days);
        return Ok(new { statusCode = 200, message = "Review queue retrieved", data });
    }

    [HttpPost("review/attempt")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> SubmitReviewAttempt([FromBody] ReviewAttemptDto body)
    {
        if (string.IsNullOrWhiteSpace(body.Answer)) throw new BadRequestException("Answer cannot be empty");
        var data = await _reviewService.SubmitReviewAttempt(
            HttpContext.RequiredUser().Id, body.Question, body.Skill, body.Answer);
        return Ok(new { statusCode = 200, message = "Review attempt evaluated", data });
    }

    // ── Proctored Batch Assessment Endpoints ──────────────────────────────────

    [HttpPost("assessment/submit")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> SubmitAssessment([FromBody] SubmitAssessmentDto body)
    {
        var userId = HttpContext.RequiredUser().Id;
        _aiTier.Premium = await _plans.IsPremium(userId);
        var result = await _interviewService.SubmitAssessment(userId, body);
        return StatusCode(201, new { statusCode = 201, message = "Assessment graded and saved", data = result });
    }

    [HttpGet("assessments")]
    [AuthGuard]
    public async Task<IActionResult> GetAssessments(
        [FromQuery] string? resumeId = null,
        [FromQuery] string? chatSessionId = null)
    {
        var userId = HttpContext.RequiredUser().Id;
        var data = await _interviewService.GetAssessments(userId, resumeId, chatSessionId);
        return Ok(new { statusCode = 200, message = "Assessment attempts fetched", data });
    }

    // ── Mock Interview Session Endpoints ─────────────────────────────────────

    [HttpPost("session/start")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> StartSession([FromBody] StartSessionDto body)
    {
        var userId = HttpContext.RequiredUser().Id;

        // Meter mock interviews for signed-in users (402 if over the monthly limit).
        await _plans.EnsureAndConsume(userId, UsageMetrics.MockInterview);
        _aiTier.Premium = await _plans.IsPremium(userId);

        var result = await _interviewService.StartSession(
            body.ResumeId, body.JobDescription, body.Mode ?? "technical", userId, body.QuestionSetId, body.Language, body.TargetRole);
        return StatusCode(201, new { statusCode = 201, message = "Session started", data = result });
    }

    [HttpPost("session/{id}/answer")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> SubmitAnswer(string id, [FromBody] SubmitAnswerDto body)
    {
        var userId = HttpContext.RequiredUser().Id;
        _aiTier.Premium = await _plans.IsPremium(userId);

        var result = await _interviewService.SubmitSessionAnswer(
            id, userId, body.QuestionIndex, body.Answer, body.StrictMode);
        return Ok(new { statusCode = 200, message = "Answer submitted", data = result });
    }

    [HttpPost("session/{id}/follow-up")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> SubmitFollowUp(string id, [FromBody] SubmitFollowUpDto body)
    {
        var userId = HttpContext.RequiredUser().Id;
        _aiTier.Premium = await _plans.IsPremium(userId);
        var result = await _interviewService.EvaluateFollowUp(
            id, userId, body.QuestionIndex, body.FollowUpQuestion, body.Answer);
        return Ok(new { statusCode = 200, message = "Follow-up evaluated", data = result });
    }

    [HttpPost("session/{id}/skip")]
    [AuthGuard]
    public async Task<IActionResult> SkipQuestion(string id, [FromBody] SubmitAnswerDto body)
    {
        var userId = HttpContext.RequiredUser().Id;
        var result = await _interviewService.SkipSessionQuestion(id, userId, body.QuestionIndex);
        return Ok(new { statusCode = 200, message = "Question skipped", data = result });
    }

    [HttpPost("session/{id}/end")]
    [AuthGuard]
    public async Task<IActionResult> EndSession(string id)
    {
        var userId = HttpContext.RequiredUser().Id;
        var result = await _interviewService.EndSession(id, userId);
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
    [AuthGuard]
    public async Task<IActionResult> GetSession(string id)
    {
        var userId = HttpContext.RequiredUser().Id;
        var result = await _interviewService.GetSession(id, userId);
        return Ok(new { statusCode = 200, message = "Session fetched", data = result });
    }

    [HttpDelete("session/{id}")]
    [AuthGuard]
    public async Task<IActionResult> DeleteSession(string id)
    {
        var userId = HttpContext.RequiredUser().Id;
        await _interviewService.DeleteSession(id, userId);
        return Ok(new { statusCode = 200, message = "Session deleted" });
    }
}
