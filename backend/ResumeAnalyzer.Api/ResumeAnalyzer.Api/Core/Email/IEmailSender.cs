namespace ResumeAnalyzer.Api.Core.Email;

/// <summary>
/// Abstraction over transactional email. `console` logs the message (dev, no
/// account needed). `resend` sends via the Resend HTTP API (prod). Selected by
/// `Email:Provider`. Same pattern as the AI and storage abstractions.
/// </summary>
public interface IEmailSender
{
    Task SendAsync(string toEmail, string subject, string htmlBody, string textBody);

    async Task<bool> SendWithResultAsync(string toEmail, string subject, string htmlBody, string textBody)
    {
        await SendAsync(toEmail, subject, htmlBody, textBody);
        return true;
    }
}
