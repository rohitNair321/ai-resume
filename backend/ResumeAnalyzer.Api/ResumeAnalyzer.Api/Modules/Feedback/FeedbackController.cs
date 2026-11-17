using System.ComponentModel.DataAnnotations;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc;
using ResumeAnalyzer.Api.Data;
using ResumeAnalyzer.Api.Modules.Auth;

namespace ResumeAnalyzer.Api.Modules.Feedback;

public class SubmitFeedbackDto
{
    [Range(0, 5)] public int Rating { get; set; }
    public List<string>? Features { get; set; }
    [MaxLength(2000)] public string? Suggestions { get; set; }
    public string? Recommend { get; set; }   // yes | not-sure | no
    public string? Page { get; set; }
    public string? Email { get; set; }
}

/// <summary>Phase 15.3 — public feedback submission (open to guests; links to the user if signed in).</summary>
[ApiController]
[Route("feedback")]
public class FeedbackController : ControllerBase
{
    private static readonly string[] RecommendValues = { "yes", "not-sure", "no" };

    private readonly AppDbContext _db;
    private readonly SessionService _sessionService;

    public FeedbackController(AppDbContext db, SessionService sessionService)
    {
        _db = db;
        _sessionService = sessionService;
    }

    [HttpPost]
    public async Task<IActionResult> Submit([FromBody] SubmitFeedbackDto dto)
    {
        var session = await _sessionService.GetSession(Request);

        var features = new JsonArray();
        foreach (var f in dto.Features ?? new List<string>())
            if (!string.IsNullOrWhiteSpace(f)) features.Add(f.Trim());

        var recommend = dto.Recommend != null && RecommendValues.Contains(dto.Recommend) ? dto.Recommend : "not-sure";

        var fb = new Data.Feedback
        {
            UserId = session?.UserId,
            Email = dto.Email,
            Rating = Math.Clamp(dto.Rating, 0, 5),
            Features = features,
            Suggestions = (dto.Suggestions ?? "").Trim(),
            Recommend = recommend,
            Page = dto.Page,
        };
        _db.Feedbacks.Add(fb);
        await _db.SaveChangesAsync();

        return Ok(new { statusCode = 200, message = "Thanks for the feedback!", data = new { id = fb.Id } });
    }
}
