using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.ResumeModule;

/// <summary>Native C# ATS scoring, ported from the former Python sidecar contract.</summary>
public class AtsService
{
    public static readonly string[] Parsers = { "generic", "naukri", "workday", "greenhouse" };

    private static readonly Dictionary<string, string[]> SectionKeywords = new()
    {
        ["experience"] = new[] { "experience", "work experience", "employment", "work history", "professional experience", "career history" },
        ["education"] = new[] { "education", "academic", "qualifications", "degree", "university", "college" },
        ["skills"] = new[] { "skills", "technical skills", "core competencies", "technologies", "tools", "expertise" },
        ["summary"] = new[] { "summary", "objective", "profile", "about me", "professional summary", "career objective", "overview" },
        ["projects"] = new[] { "projects", "personal projects", "key projects", "portfolio" },
        ["certifications"] = new[] { "certifications", "certificates", "courses", "credentials", "achievements" },
        ["contact"] = new[] { "contact", "phone", "email", "address", "linkedin", "github" },
    };

    private static readonly HashSet<string> ActionVerbs = new(StringComparer.OrdinalIgnoreCase)
    {
        "led", "built", "designed", "developed", "managed", "created", "improved", "increased", "reduced",
        "implemented", "launched", "delivered", "optimized", "architected", "migrated", "automated", "scaled",
        "mentored", "collaborated", "achieved", "deployed", "integrated", "engineered", "streamlined",
    };

    private static readonly Regex WordPattern = new(@"\b[a-zA-Z][a-zA-Z+#.\-]{1,}\b", RegexOptions.Compiled);
    private static readonly Regex MobilePattern = new(@"(mobile|phone|contact|mob)[:\s]*(\+91|0)?[\s\-]?\d{5}[\s\-]?\d{5}", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex EmailPattern = new(@"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}", RegexOptions.Compiled);
    private static readonly Regex LinkedInPattern = new(@"linkedin\.com/in/", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex DobPattern = new(@"(date of birth|d\.?o\.?b|born on)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex PhotoPattern = new(@"(photo|photograph|passport size)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex SalaryPattern = new(@"(current salary|expected salary|ctc|lpa|per annum)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex ReferencesPattern = new(@"^references?\s*$", RegexOptions.IgnoreCase | RegexOptions.Multiline | RegexOptions.Compiled);

    private static readonly (Regex Pattern, string Message)[] FormattingPatterns =
    {
        (new Regex(@"\|.*\|", RegexOptions.Compiled), "Tables detected — most ATS parsers cannot read table content."),
        (new Regex(@"[\uD800-\uDBFF][\uDC00-\uDFFF]|[☀-➿]", RegexOptions.Compiled), "Emojis found — remove them to avoid garbled text in ATS."),
        (new Regex("[•◦▪▫●■□‣⁃▶►◆◇]", RegexOptions.Compiled), "Non-standard bullet symbols — use plain hyphens or asterisks."),
        (new Regex(@" {5,}", RegexOptions.Compiled), "Excessive spacing detected — may indicate multi-column layout which confuses ATS."),
        (new Regex(@"(?i)(page \d+ of \d+|confidential|private)", RegexOptions.Compiled), "Page numbers or confidential markers found — ATS may misparse these as content."),
    };

    private readonly AppDbContext _db;
    public AtsService(AppDbContext db)
    {
        _db = db;
    }

    public async Task<JsonNode> AnalyzeResume(string resumeId, string parser, string? userId, string? sessionId)
    {
        if (string.IsNullOrWhiteSpace(userId) && string.IsNullOrWhiteSpace(sessionId))
            throw new UnauthorizedException("An authenticated user or active guest session is required");
        var resume = await _db.Resumes.AsNoTracking().FirstOrDefaultAsync(r => r.Id == resumeId);
        if (resume == null) throw new NotFoundException("Resume not found");
        var ownedByUser = !string.IsNullOrWhiteSpace(userId) && resume.UserId == userId;
        var ownedBySession = !string.IsNullOrWhiteSpace(sessionId) && resume.SessionId == sessionId;
        if (!ownedByUser && !ownedBySession) throw new ForbiddenException("Access denied");
        if (string.IsNullOrWhiteSpace(resume.RawText))
            throw new BadRequestException("Resume has no extracted text to analyze");

        return AnalyzeText(resume.RawText, parser);
    }

    public JsonNode AnalyzeText(string text, string parser = "generic")
    {
        text = text.Trim();
        if (text.Length == 0) throw new BadRequestException("text is required");
        if (!Parsers.Contains(parser, StringComparer.OrdinalIgnoreCase))
            throw new BadRequestException("Unsupported ATS parser");

        var sections = new JsonObject();
        foreach (var (section, keywords) in SectionKeywords)
        {
            var found = keywords.Any(keyword => Regex.IsMatch(text,
                $@"(?im)^[ \t]*{Regex.Escape(keyword)}[ \t]*[:\-]?\s*$"));
            sections[section] = found;
        }

        var formattingIssues = FormattingPatterns
            .Where(item => item.Pattern.IsMatch(text))
            .Select(item => item.Message)
            .ToArray();
        var words = WordPattern.Matches(text).Select(match => match.Value).ToArray();
        var actionVerbCount = words.Count(ActionVerbs.Contains);
        var actionVerbRatio = words.Length == 0 ? 0 : Math.Round((double)actionVerbCount / words.Length, 3);
        var naukri = parser.Equals("naukri", StringComparison.OrdinalIgnoreCase)
            ? CheckNaukri(text)
            : null;

        var score = 0;
        var weights = new Dictionary<string, int>
        {
            ["contact"] = 10, ["experience"] = 15, ["education"] = 10, ["skills"] = 10, ["summary"] = 5,
        };
        foreach (var (section, weight) in weights)
            if (sections[section]?.GetValue<bool>() == true) score += weight;
        score += Math.Max(0, 30 - formattingIssues.Length * 8);
        if (words.Length >= 300) score += 10;
        else if (words.Length >= 150) score += 5;
        if (actionVerbRatio >= 0.02) score += 10;
        else if (actionVerbRatio >= 0.01) score += 5;
        score = Math.Min(100, score);

        if (naukri != null)
        {
            if (naukri["has_mobile"]!.GetValue<bool>() && naukri["has_email"]!.GetValue<bool>()) score = Math.Min(100, score + 5);
            if (naukri["has_dob"]!.GetValue<bool>() || naukri["has_salary_mentioned"]!.GetValue<bool>()) score = Math.Max(0, score - 5);
        }

        var topFixes = BuildSuggestions(sections, formattingIssues, words.Length, actionVerbRatio, parser, naukri);
        var missingSections = SectionKeywords.Keys
            .Where(section => sections[section]?.GetValue<bool>() != true && section is "experience" or "skills" or "education")
            .ToArray();

        return new JsonObject
        {
            ["score"] = score,
            ["level"] = score >= 80 ? "high" : score >= 55 ? "mid" : "low",
            ["parser"] = parser,
            ["sections"] = sections,
            ["missing_sections"] = new JsonArray(missingSections.Select(item => (JsonNode?)JsonValue.Create(item)).ToArray()),
            ["formatting_issues"] = new JsonArray(formattingIssues.Select(item => (JsonNode?)JsonValue.Create(item)).ToArray()),
            ["keyword_density"] = new JsonObject
            {
                ["total_words"] = words.Length,
                ["action_verb_count"] = actionVerbCount,
                ["action_verb_ratio"] = actionVerbRatio,
            },
            ["suggestions"] = new JsonArray(topFixes.Select(item => (JsonNode?)JsonValue.Create(item)).ToArray()),
            ["topFixes"] = new JsonArray(topFixes.Select(item => (JsonNode?)JsonValue.Create(item)).ToArray()),
            ["wordCount"] = words.Length,
            ["naukri"] = naukri?.DeepClone(),
        };
    }

    private static JsonObject CheckNaukri(string text) => new()
    {
        ["has_mobile"] = MobilePattern.IsMatch(text),
        ["has_email"] = EmailPattern.IsMatch(text),
        ["has_linkedin"] = LinkedInPattern.IsMatch(text),
        ["has_dob"] = DobPattern.IsMatch(text),
        ["has_photo_reference"] = PhotoPattern.IsMatch(text),
        ["has_salary_mentioned"] = SalaryPattern.IsMatch(text),
        ["has_references"] = ReferencesPattern.IsMatch(text),
    };

    private static List<string> BuildSuggestions(JsonObject sections, string[] formattingIssues,
        int wordCount, double actionVerbRatio, string parser, JsonObject? naukri)
    {
        var tips = new List<string>();
        foreach (var section in new[] { "experience", "skills", "summary" })
            if (sections[section]?.GetValue<bool>() != true)
                tips.Add($"Add a clearly-labelled '{char.ToUpperInvariant(section[0])}{section[1..]}' section — ATS parsers look for this heading.");
        if (formattingIssues.Length > 0)
            tips.Add("Fix formatting issues listed above before uploading to job boards.");
        if (actionVerbRatio < 0.02)
            tips.Add("Use more action verbs (led, built, improved…) at the start of bullet points.");
        if (wordCount < 200)
            tips.Add("Resume text is very short — expand bullet points with measurable outcomes.");

        if (parser.Equals("naukri", StringComparison.OrdinalIgnoreCase) && naukri != null)
        {
            if (naukri["has_mobile"]?.GetValue<bool>() != true)
                tips.Add("Naukri: Add a 10-digit Indian mobile number — RChilli extracts this for recruiter calls.");
            if (naukri["has_email"]?.GetValue<bool>() != true)
                tips.Add("Naukri: Ensure your email address is present in plain text.");
            if (naukri["has_linkedin"]?.GetValue<bool>() != true)
                tips.Add("Naukri: Add your LinkedIn URL (linkedin.com/in/yourname) — boosts profile completeness score.");
            if (naukri["has_dob"]?.GetValue<bool>() == true)
                tips.Add("Naukri: Remove Date of Birth — not required and can invite bias.");
            if (naukri["has_photo_reference"]?.GetValue<bool>() == true)
                tips.Add("Naukri: Remove photo references — upload separately via Naukri profile, not the resume.");
            if (naukri["has_salary_mentioned"]?.GetValue<bool>() == true)
                tips.Add("Naukri: Remove salary figures from the resume — enter them in Naukri profile fields instead.");
            if (naukri["has_references"]?.GetValue<bool>() == true)
                tips.Add("Naukri: Remove 'References available on request' section — it wastes space and isn't read.");
        }
        return tips;
    }
}
