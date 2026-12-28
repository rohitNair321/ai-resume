using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Modules.Auth;

namespace ResumeAnalyzer.Api.Modules.Gap;

public class SubmitGapAnswerDto
{
    [Range(0, int.MaxValue)] public int QuestionIndex { get; set; }
    [Required, MaxLength(10000)] public string Answer { get; set; } = "";
}

[ApiController]
[Route("gap")]
public class GapController : ControllerBase
{
    private readonly GapService _gapService;

    public GapController(GapService gapService) => _gapService = gapService;

    // GET /gap/readiness — literal route, matched before /gap/{id}
    [HttpGet("readiness")]
    [AuthGuard]
    public async Task<IActionResult> GetReadinessScore()
    {
        var data = await _gapService.GetReadinessScore(HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Readiness score retrieved", data });
    }

    // GET /gap/practice/{id} — declared before /gap/{id} is irrelevant in ASP.NET
    // (literal segment "practice" wins over the {id} parameter automatically)
    [HttpGet("practice/{id}")]
    [AuthGuard]
    public async Task<IActionResult> GetPracticeSession(string id)
    {
        var data = await _gapService.GetGapPracticeSession(id, HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Practice session retrieved", data });
    }

    [HttpPost("practice/{id}/answer")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> SubmitAnswer(string id, [FromBody] SubmitGapAnswerDto dto)
    {
        if (string.IsNullOrWhiteSpace(dto.Answer)) throw new BadRequestException("Answer cannot be empty");
        var data = await _gapService.EvaluateGapAnswer(id, dto.QuestionIndex, dto.Answer, HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Answer evaluated", data });
    }

    [HttpGet("{id}")]
    [AuthGuard]
    public async Task<IActionResult> GetGapAnalysis(string id)
    {
        var data = await _gapService.GetGapAnalysis(id, HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Gap analysis retrieved", data });
    }

    [HttpPost("{id}/practice")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> StartPractice(string id)
    {
        var data = await _gapService.StartGapPractice(id, HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Practice session started", data });
    }
}
