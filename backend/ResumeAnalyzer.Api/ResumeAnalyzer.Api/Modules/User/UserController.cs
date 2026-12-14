using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Modules.Auth;

namespace ResumeAnalyzer.Api.Modules.UserModule;

[ApiController]
[Route("user")]
public class UserController : ControllerBase
{
    private readonly UserService _userService;
    private readonly SessionService _sessionService;

    public UserController(UserService userService, SessionService sessionService)
    {
        _userService = userService;
        _sessionService = sessionService;
    }

    // GET /user/me — full profile for the logged-in user
    [HttpGet("me")]
    [AuthGuard]
    public async Task<IActionResult> GetMe()
    {
        var user = await _userService.FindById(HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Profile fetched", data = _userService.ToPublicProfile(user) });
    }

    // PATCH /user/me — update editable profile fields
    [HttpPatch("me")]
    [AuthGuard]
    public async Task<IActionResult> UpdateMe([FromBody] UpdateUserDto dto)
    {
        var user = await _userService.Update(HttpContext.RequiredUser().Id, dto);
        return Ok(new { statusCode = 200, message = "Profile updated", data = _userService.ToPublicProfile(user) });
    }

    // POST /user/avatar — multipart upload, max 5 MB
    [HttpPost("avatar")]
    [AuthGuard]
    public async Task<IActionResult> UploadAvatar(IFormFile? avatar)
    {
        if (avatar == null)
        {
            return StatusCode(400, new { statusCode = 400, message = "No file uploaded" });
        }

        var user = await _userService.UploadAvatar(HttpContext.RequiredUser().Id, avatar);
        return Ok(new { statusCode = 200, message = "Avatar updated", data = new { avatarUrl = user.AvatarUrl } });
    }

    // GET /user/export — download all of the user's data as a JSON file (Phase 16.1)
    [HttpGet("export")]
    [AuthGuard]
    public async Task<IActionResult> ExportData()
    {
        var data = await _userService.ExportData(HttpContext.RequiredUser().Id);
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web) { WriteIndented = true };
        options.Converters.Add(new UtcDateTimeConverter());
        var json = JsonSerializer.Serialize(data, options);
        var name = $"prepai-my-data-{DateTime.UtcNow:yyyy-MM-dd}.json";
        return File(Encoding.UTF8.GetBytes(json), "application/json", name);
    }

    // DELETE /user/me — permanently delete the account + all data, then clear the session (Phase 16.1)
    [HttpDelete("me")]
    [AuthGuard]
    public async Task<IActionResult> DeleteMe()
    {
        var userId = HttpContext.RequiredUser().Id;
        await _userService.DeleteAccount(userId);
        await _sessionService.Invalidate(Request, Response);   // clears the session cookie
        return Ok(new { statusCode = 200, message = "Account deleted" });
    }
}
