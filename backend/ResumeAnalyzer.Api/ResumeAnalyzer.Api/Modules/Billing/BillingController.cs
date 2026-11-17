using Microsoft.AspNetCore.Mvc;
using ResumeAnalyzer.Api.Modules.Auth;

namespace ResumeAnalyzer.Api.Modules.Billing;

[ApiController]
[Route("billing")]
public class BillingController : ControllerBase
{
    private readonly PlanService _plans;

    public BillingController(PlanService plans) => _plans = plans;

    /// <summary>Current plan, this month's usage, and limits — powers the UI meters + upgrade prompts.</summary>
    [HttpGet("me")]
    [AuthGuard]
    public async Task<IActionResult> GetMine()
    {
        var data = await _plans.GetSummary(HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Billing summary", data });
    }
}
