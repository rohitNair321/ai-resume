using Microsoft.AspNetCore.Mvc;
using ResumeAnalyzer.Api.Modules.Auth;

namespace ResumeAnalyzer.Api.Modules.Insights;

[ApiController]
[Route("insights")]
public class InsightsController : ControllerBase
{
    private readonly InsightsService _insights;

    public InsightsController(InsightsService insights) => _insights = insights;

    // GET /insights/dashboard — readiness + score trends over time (Phase 12.1)
    [HttpGet("dashboard")]
    [AuthGuard]
    public async Task<IActionResult> GetDashboard()
    {
        var data = await _insights.GetDashboard(HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Insights dashboard retrieved", data });
    }
}
