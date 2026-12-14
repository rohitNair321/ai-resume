using Microsoft.AspNetCore.Mvc;
using System.ComponentModel.DataAnnotations;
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

public sealed class CreateAdminUserDto
{
    public string Name { get; set; } = "";
    public string Email { get; set; } = "";
    public string Role { get; set; } = "USER";
}

public sealed record ReplyToFeedbackDto
{
    [Required, MinLength(1), MaxLength(5000)]
    public required string Message { get; init; }
}

[ApiController]
[Route("admin")]
[Route("api/admin")]
[AdminGuard]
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

    [HttpGet("dashboard-stats")]
    public async Task<IActionResult> GetDashboardStats() => Ok(await _adminService.GetStats());

    [HttpPost("users")]
    [SuperAdminGuard]
    public async Task<IActionResult> CreateUser([FromBody] CreateAdminUserDto body)
        => Ok(await _adminService.CreateUser(body.Name, body.Email, body.Role));

    [HttpDelete("users/{id}")]
    [SuperAdminGuard]
    public async Task<IActionResult> DeleteUser(string id)
    {
        await _adminService.DeleteUser(id, HttpContext.RequiredUser().Id);
        return NoContent();
    }

    [HttpPost("users/{id}/bypass-tier")]
    [SuperAdminGuard]
    public async Task<IActionResult> ToggleBillingBypass(string id)
        => Ok(await _adminService.ToggleBillingBypass(id));

    [HttpGet("users/{id}")]
    public async Task<IActionResult> GetUserDetail(string id)
    {
        return Ok(await _adminService.GetUserDetail(id));
    }

    [HttpPatch("users/{id}/role")]
    [SuperAdminGuard]
    public async Task<IActionResult> UpdateUserRole(string id, [FromBody] UpdateRoleDto body)
    {
        var adminId = HttpContext.RequiredUser().Id;
        return Ok(await _adminService.UpdateUserRole(id, body.Role, adminId));
    }

    // Grant a plan directly (comp / testing the paid experience before Razorpay is wired).
    [HttpPatch("users/{id}/plan")]
    [SuperAdminGuard]
    public async Task<IActionResult> UpdateUserPlan(string id, [FromBody] UpdatePlanDto body)
    {
        return Ok(await _adminService.UpdateUserPlan(id, body.Plan));
    }

    // ── Platform stats ────────────────────────────────────────────────────────

    [HttpGet("stats")]
    public async Task<IActionResult> GetStats() => Ok(await _adminService.GetStats());

    // ── Feedback ──────────────────────────────────────────────────────────────

    [HttpGet("feedback")]
    public async Task<IActionResult> GetFeedback(
        [FromQuery] int page = 1, [FromQuery] int limit = 50, CancellationToken cancellationToken = default)
        => Ok(await _adminService.GetFeedback(page, limit, cancellationToken));

    /// <summary>Returns feedback rating aggregates and 1–5 satisfaction counts.</summary>
    [HttpGet("feedback/analytics")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<IActionResult> GetFeedbackAnalytics(CancellationToken cancellationToken)
        => Ok(await _adminService.GetFeedbackAnalytics(cancellationToken));

    /// <summary>Returns all feedback records ordered newest first.</summary>
    [HttpGet("feedback/records")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<IActionResult> GetFeedbackRecords(CancellationToken cancellationToken)
        => Ok(await _adminService.GetFeedbackRecords(cancellationToken));

    /// <summary>Sends and records an administrative reply to a feedback submission.</summary>
    [HttpPost("feedback/{id:guid}/reply")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> ReplyToFeedback(
        Guid id, [FromBody] ReplyToFeedbackDto body, CancellationToken cancellationToken)
        => Ok(await _adminService.ReplyToFeedback(
            id, body.Message, User.Identity?.Name ?? "ADMIN", cancellationToken));

    [HttpPatch("feedback/{id}/status")]
    public async Task<IActionResult> UpdateFeedbackStatus(
        string id, [FromBody] UpdateFeedbackStatusDto body, CancellationToken cancellationToken)
        => Ok(await _adminService.UpdateFeedbackStatus(id, body.Status, cancellationToken));
}
