namespace ResumeAnalyzer.Api.Core.Email;

/// <summary>
/// Dev driver: logs the email (including the plain-text body, so OTP codes are
/// visible in the console) instead of sending it. Default when no Resend key is set.
/// </summary>
public class ConsoleEmailSender : IEmailSender
{
    private readonly ILogger<ConsoleEmailSender> _logger;

    public ConsoleEmailSender(ILogger<ConsoleEmailSender> logger) => _logger = logger;

    public Task SendAsync(string toEmail, string subject, string htmlBody, string textBody)
    {
        _logger.LogInformation(
            "[Email:console] to={To} subject=\"{Subject}\"\n---\n{Body}\n---",
            toEmail, subject, textBody);
        return Task.CompletedTask;
    }
}
