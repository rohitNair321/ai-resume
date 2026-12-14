namespace ResumeAnalyzer.Api.Core.Storage;

/// <summary>
/// Abstraction over where uploaded files live. `local` writes under ./uploads
/// (dev; served by the /uploads static-file middleware). `r2` writes to a
/// Cloudflare R2 bucket (prod; Render's disk is ephemeral). Selected by
/// `Storage:Provider`. Same pattern as the AI provider abstraction.
/// </summary>
public interface IFileStorage
{
    /// <summary>
    /// Persist <paramref name="content"/> at <paramref name="key"/>
    /// (e.g. "avatars/userid-123.jpg") and return an absolute public URL to it.
    /// </summary>
    Task<string> SaveAsync(string key, byte[] content, string contentType);
}
