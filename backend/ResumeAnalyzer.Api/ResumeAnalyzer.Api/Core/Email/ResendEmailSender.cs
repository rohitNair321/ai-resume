using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;

namespace ResumeAnalyzer.Api.Core.Email;

/// <summary>
/// Production driver: Resend (https://resend.com) transactional email HTTP API.
/// Config under `Email` — `Email:From` must be an address on a domain verified in
/// Resend (or `onboarding@resend.dev` for testing to your own address only).
/// Config read lazily so a missing key only fails an actual send.
/// </summary>
public class ResendEmailSender : IEmailSender
{
    private readonly IHttpClientFactory _httpFactory;
    private readonly IConfiguration _config;
    private readonly ILogger<ResendEmailSender> _logger;

    public ResendEmailSender(IHttpClientFactory httpFactory, IConfiguration config, ILogger<ResendEmailSender> logger)
    {
        _httpFactory = httpFactory;
        _config = config;
        _logger = logger;
    }

    private string ApiKey => Require("Email:Resend:ApiKey");
    private string From => Require("Email:From");

    public async Task SendAsync(string toEmail, string subject, string htmlBody, string textBody)
    {
        await SendWithResultAsync(toEmail, subject, htmlBody, textBody);
    }

    public async Task<bool> SendWithResultAsync(string toEmail, string subject, string htmlBody, string textBody)
    {
        var payload = new JsonObject
        {
            ["from"] = From,
            ["to"] = new JsonArray(toEmail),
            ["subject"] = subject,
            ["html"] = htmlBody,
            ["text"] = textBody,
        };

        using var req = new HttpRequestMessage(HttpMethod.Post, "https://api.resend.com/emails")
        {
            Content = new StringContent(payload.ToJsonString(), Encoding.UTF8, "application/json"),
        };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", ApiKey);

        using var res = await _httpFactory.CreateClient().SendAsync(req);
        if (!res.IsSuccessStatusCode)
        {
            var body = await res.Content.ReadAsStringAsync();
            // Don't throw into the caller's flow — email failure shouldn't 500 a
            // password-reset request (which always returns a generic success message).
            _logger.LogError("[Email:resend] send to {To} failed ({Status}): {Body}",
                toEmail, (int)res.StatusCode, body);
            return false;
        }

        _logger.LogInformation("[Email:resend] sent to {To} subject=\"{Subject}\"", toEmail, subject);
        return true;
    }

    private string Require(string path)
        => _config[path] is { Length: > 0 } v
            ? v
            : throw new InvalidOperationException(
                $"Missing config {path} (env var {path.Replace(":", "__")}) — required for the Resend email provider.");
}
