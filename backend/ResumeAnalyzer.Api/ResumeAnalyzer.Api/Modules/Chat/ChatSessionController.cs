using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using ResumeAnalyzer.Api.Modules.Auth;
using System.ComponentModel.DataAnnotations;

namespace ResumeAnalyzer.Api.Modules.Chat;

public class CreateChatSessionDto
{
    public string? Title { get; set; }
    public string? JobDescription { get; set; }
}

public class ChatMessageDto
{
    [Required, MaxLength(4000)] public string Message { get; set; } = "";
    public string? SessionId { get; set; }
}

[ApiController]
[Route("chat")]
public class ChatSessionController : ControllerBase
{
    private readonly ChatSessionService _chatSessionService;
    private readonly SessionService _sessionService;

    public ChatSessionController(ChatSessionService chatSessionService, SessionService sessionService)
    {
        _chatSessionService = chatSessionService;
        _sessionService = sessionService;
    }

    // NestJS returned 200 + { error, statusCode } instead of a real 401 here —
    // preserved so the frontend behaves identically.
    private static object UnauthorizedBody() => new { error = "Unauthorized", statusCode = 401 };

    [HttpPost("sessions")]
    public async Task<IActionResult> CreateSession([FromBody] CreateChatSessionDto dto)
    {
        var session = await _sessionService.GetOrCreate(Request, Response);
        var userId = session?.UserId;
        if (userId == null) return StatusCode(201, UnauthorizedBody());

        var chatSession = await _chatSessionService.CreateSession(userId, dto.Title, dto.JobDescription);
        return StatusCode(201, new { data = chatSession, message = "Chat session created" });
    }

    [HttpGet("sessions")]
    public async Task<IActionResult> GetSessions()
    {
        var session = await _sessionService.GetSession(Request);
        var userId = session?.UserId;
        if (userId == null) return Ok(UnauthorizedBody());

        var sessions = await _chatSessionService.GetSessions(userId);
        return Ok(new { data = sessions, message = "Chat sessions retrieved" });
    }

    [HttpGet("sessions/{id}")]
    public async Task<IActionResult> GetSessionDetails(string id)
    {
        var session = await _sessionService.GetSession(Request);
        var userId = session?.UserId;
        if (userId == null) return Ok(UnauthorizedBody());

        var chatSession = await _chatSessionService.GetSessionById(id, userId);
        return Ok(new { data = chatSession, message = "Chat session details retrieved" });
    }

    [HttpPatch("sessions/{id}")]
    public async Task<IActionResult> UpdateSession(string id, [FromBody] UpdateChatSessionDto dto)
    {
        var session = await _sessionService.GetSession(Request);
        var userId = session?.UserId;
        if (userId == null) return Ok(UnauthorizedBody());

        var updated = await _chatSessionService.UpdateSession(id, userId, dto);
        return Ok(new { data = updated, message = "Chat session updated" });
    }

    [HttpDelete("sessions/{id}")]
    public async Task<IActionResult> DeleteSession(string id)
    {
        var session = await _sessionService.GetSession(Request);
        var userId = session?.UserId;
        if (userId == null) return Ok(UnauthorizedBody());

        await _chatSessionService.DeleteSession(id, userId);
        return Ok(new { message = "Chat session deleted" });
    }

    // ── Chat with AI about resume analysis (legacy: body.sessionId) ──────────

    [HttpPost("message")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> ChatMessage([FromBody] ChatMessageDto body)
    {
        var userId = HttpContext.RequiredUser().Id;

        var reply = await _chatSessionService.ChatWithAi(body.SessionId, userId, body.Message);
        return Ok(new { reply });
    }

    // ── Chat with AI — per-session endpoint (NAV-3) ───────────────────────────

    [HttpPost("sessions/{id}/message")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> ChatSessionMessage(string id, [FromBody] ChatMessageDto body)
    {
        var userId = HttpContext.RequiredUser().Id;

        var reply = await _chatSessionService.ChatWithAi(id, userId, body.Message);
        return Ok(new { reply });
    }
}
