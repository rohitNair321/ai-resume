namespace ResumeAnalyzer.Api.Config;

public static class Plans
{
    public const string Free = "free";
    public const string Pro = "pro";
    public const string Premium = "premium";

    public static bool IsValid(string plan) => plan is Free or Pro or Premium;
}

/// <summary>Metered usage keys (monthly). Feature gates are booleans on PlanLimits.</summary>
public static class UsageMetrics
{
    public const string ResumeAnalysis = "resume_analysis";
    public const string MockInterview = "mock_interview";
    public const string Export = "export";
}

/// <summary>Per-plan limits. Monthly caps use -1 for unlimited.</summary>
public record PlanLimits(
    int AnalysesPerMonth,
    int MockInterviewsPerMonth,
    bool ExportsAllowed,
    bool PremiumFeatures,   // tailor, cover letter, full roadmap, etc.
    bool CloudAi)           // NVIDIA cloud models vs local
{
    public const int Unlimited = -1;

    public static PlanLimits For(string plan) => plan switch
    {
        Plans.Pro => new PlanLimits(Unlimited, Unlimited, ExportsAllowed: true, PremiumFeatures: true, CloudAi: false),
        Plans.Premium => new PlanLimits(Unlimited, Unlimited, ExportsAllowed: true, PremiumFeatures: true, CloudAi: true),
        _ => new PlanLimits(AnalysesPerMonth: 3, MockInterviewsPerMonth: 1, ExportsAllowed: false, PremiumFeatures: false, CloudAi: false),
    };

    public int LimitFor(string metric) => metric switch
    {
        UsageMetrics.ResumeAnalysis => AnalysesPerMonth,
        UsageMetrics.MockInterview => MockInterviewsPerMonth,
        UsageMetrics.Export => ExportsAllowed ? Unlimited : 0,
        _ => Unlimited,
    };
}
