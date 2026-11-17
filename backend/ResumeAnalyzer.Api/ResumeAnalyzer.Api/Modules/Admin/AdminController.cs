using Microsoft.AspNetCore.Mvc;
using ResumeAnalyzer.Api.Modules.Auth;

namespace ResumeAnalyzer.Api.Modules.Admin;

public class UpdateRoleDto
{
    public string Role { get; set; } = "";
}

public class UpdatePlanDto
{
    public string Plan { get; set; } = "";
}

public class UpdateFeedbackStatusDto
{
    public string Status { get; set; } = "";
}

[ApiController]
[Route("admin")]
[SuperAdminGuard]   // applied to ALL routes in this controller
public class AdminController : ControllerBase
{
    private readonly AdminService _adminService;

    public AdminController(AdminService adminService) => _adminService = adminService;

    // ── Users ─────────────────────────────────────────────────────────────────

    [HttpGet("users")]
    public async Task<IActionResult> GetUsers(
        [FromQuery] int page = 1, [FromQuery] int limit = 50, [FromQuery] string? search = null)
    {
        return Ok(await _adminService.GetUsers(page, limit, search));
    }

    [HttpGet("users/{id}")]
    public async Task<IActionResult> GetUserDetail(string id)
    {
        return Ok(await _adminService.GetUserDetail(id));
    }

    [HttpPatch("users/{id}/role")]
    public async Task<IActionResult> UpdateUserRole(string id, [FromBody] UpdateRoleDto body)
    {
        var adminId = HttpContext.RequiredUser().Id;
        return Ok(await _adminService.UpdateUserRole(id, body.Role, adminId));
    }

    // Grant a plan directly (comp / testing the paid experience before Razorpay is wired).
    [HttpPatch("users/{id}/plan")]
    public async Task<IActionResult> UpdateUserPlan(string id, [FromBody] UpdatePlanDto body)
    {
        return Ok(await _adminService.UpdateUserPlan(id, body.Plan));
    }

    // ── Platform stats ────────────────────────────────────────────────────────

    [HttpGet("stats")]
    public async Task<IActionResult> GetStats() => Ok(await _adminService.GetStats());

    // ── Feedback ──────────────────────────────────────────────────────────────

    [HttpGet("feedback")]
    public async Task<IActionResult> GetFeedback([FromQuery] int page = 1, [FromQuery] int limit = 50)
        => Ok(await _adminService.GetFeedback(page, limit));

    [HttpPatch("feedback/{id}/status")]
    public async Task<IActionResult> UpdateFeedbackStatus(string id, [FromBody] UpdateFeedbackStatusDto body)
        => Ok(await _adminService.UpdateFeedbackStatus(id, body.Status));
}
