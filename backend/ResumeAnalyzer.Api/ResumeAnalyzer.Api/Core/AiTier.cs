namespace ResumeAnalyzer.Api.Core;

/// <summary>
/// Per-request AI tier flag (scoped). Plan-aware entry points set Premium=true for
/// Premium-plan users; AiService reads it to pick premium models (Ai:{Provider}:PremiumModels).
/// Defaults to the standard tier, so anything that doesn't set it is unaffected.
/// </summary>
public class AiTier
{
    public bool Premium { get; set; }
}
