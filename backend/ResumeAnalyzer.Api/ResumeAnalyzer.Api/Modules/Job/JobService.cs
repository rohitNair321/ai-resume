using System.Text.Json.Nodes;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Core;

namespace ResumeAnalyzer.Api.Modules.Job;

public class JobMatchResult
{
    public double MatchScore { get; set; }
    public JsonNode MatchedSkills { get; set; } = new JsonArray();
    public JsonNode MissingSkills { get; set; } = new JsonArray();
    public JsonNode NiceToHaveSkills { get; set; } = new JsonArray();
    public string Summary { get; set; } = "";

    // Phase 13.3 — per-gap criticality + JD evidence quotes; "method" = grounded | llm | resume_audit.
    public JsonNode Gaps { get; set; } = new JsonArray();
    public string Method { get; set; } = "llm";
    public string? InferredRole { get; set; }

    public object ToData() => new
    {
        matchScore = MatchScore,
        matchedSkills = MatchedSkills,
        missingSkills = MissingSkills,
        niceToHaveSkills = NiceToHaveSkills,
        summary = Summary,
        gaps = Gaps,
        method = Method,
        inferredRole = InferredRole,
    };

    public object ToResponse() => new { statusCode = 200, message = "Job match completed", data = ToData() };
}

/// <summary>Scores resume skill fit against a target Job Description.</summary>
public class JobService
{
    private readonly AiService _ai;
    private readonly SkillMatchService _skillMatch;
    private readonly ILogger<JobService> _logger;

    public JobService(AiService ai, SkillMatchService skillMatch, ILogger<JobService> logger)
    {
        _ai = ai;
        _skillMatch = skillMatch;
        _logger = logger;
    }

    public static bool IsResumeOnlyMode(string? jobDescription)
        => string.IsNullOrWhiteSpace(jobDescription);

    private static readonly HashSet<string> GenericJdHeadings = new(StringComparer.OrdinalIgnoreCase)
    {
        "about the job", "about this job", "about the role", "about this role",
        "job description", "position description", "role description",
        "position overview", "role overview", "job overview", "overview",
        "job summary", "role summary", "position summary", "summary",
        "description", "company overview", "about us", "who we are",
        "the role", "the opportunity", "job details", "introduction",
        "what you'll do", "what you will do", "responsibilities",
        "key responsibilities", "requirements", "qualifications",
    };

    private static readonly System.Text.RegularExpressions.Regex ProseSentencePrefix = new(
        @"^(?:we\s+are|our\s+team|join\s+us|you\s+will|in\s+this\s+role|as\s+a\s+|we're\s+)",
        System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.Compiled);

    /// <summary>
    /// Derives a concise, human-readable role title for a JD analysis:
    /// - Pass 0: prefers explicit inferredRole when non-boilerplate.
    /// - Pass 1: scans top lines for explicit `Job Title:` / `Role:` / `Position:` labels first.
    /// - Pass 2: picks the first short non-boilerplate heading line (skipping LinkedIn `"About the job"` and prose intros).
    /// </summary>
    public static string? ExtractSmartJobTitle(string? jobDescription, string? inferredRole = null)
    {
        var cleanInferred = CleanCandidateHeading(inferredRole);
        if (!string.IsNullOrWhiteSpace(cleanInferred))
            return TruncateTitle(cleanInferred);

        if (string.IsNullOrWhiteSpace(jobDescription)) return null;

        var lines = jobDescription
            .Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)
            .Select(l => l.Trim().TrimStart('#', '*', '-', '•', '–', '—').Trim())
            .Where(l => l.Length >= 3)
            .ToList();

        // Pass 1: explicit labeled title anywhere near the top of the JD
        foreach (var line in lines.Take(15))
        {
            var labelMatch = System.Text.RegularExpressions.Regex.Match(
                line, @"^(?:job\s*title|role|position|title)\s*[:\-–]\s*(.+)$",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            if (!labelMatch.Success) continue;
            var labeled = CleanCandidateHeading(labelMatch.Groups[1].Value);
            if (!string.IsNullOrWhiteSpace(labeled))
                return TruncateTitle(labeled);
        }

        // Pass 2: first concise heading-like line (skip prose sentences like "We are looking for...")
        foreach (var line in lines.Take(12))
        {
            if (line.Length > 85 || ProseSentencePrefix.IsMatch(line)) continue;
            var candidate = CleanCandidateHeading(line);
            if (!string.IsNullOrWhiteSpace(candidate))
                return TruncateTitle(candidate);
        }

        // Pass 3: fallback to any non-boilerplate line
        foreach (var line in lines.Take(6))
        {
            var candidate = CleanCandidateHeading(line);
            if (!string.IsNullOrWhiteSpace(candidate))
                return TruncateTitle(candidate);
        }

        return null;
    }

    private static string? CleanCandidateHeading(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var normalized = raw.Trim().TrimEnd(':', '-', '–', '—').Trim();
        if (normalized.Length < 3) return null;
        if (GenericJdHeadings.Contains(normalized)) return null;
        return normalized;
    }

    private static string TruncateTitle(string value, int maxLength = 56)
        => value.Length > maxLength ? $"{value[..(maxLength - 1)].TrimEnd()}…" : value;

    public async Task<JobMatchResult> MatchJob(
        List<string> skills,
        string? jobDescription,
        string? resumeId = null,
        string? resumeSummary = null,
        string? resumeExperience = null)
    {
        var jd = (jobDescription ?? "").Trim();
        if (IsResumeOnlyMode(jd))
        {
            return await AuditResumeWithoutJd(skills, resumeSummary, resumeExperience);
        }

        // Try the deterministic embedding pre-pass first; falls through to pure-LLM if RAG is disabled.
        var grounded = await _skillMatch.Analyze(skills, jd);
        if (grounded != null)
        {
            grounded.InferredRole ??= ExtractSmartJobTitle(jd, null);
            _logger.LogInformation("[JobMatch] grounded score={Score} matched={M} gaps={G}",
                grounded.MatchScore, (grounded.MatchedSkills as JsonArray)?.Count, (grounded.Gaps as JsonArray)?.Count);
            return grounded;
        }

        var prompt = $@"You are a senior technical recruiter scoring a candidate's fit for a job opening.

## Context
Candidate skills: {string.Join(", ", skills)}

Job description:
{jd.Substring(0, Math.Min(jd.Length, 3000))}

## Task
1. Extract a crisp, human-readable job title / role name from the JD (e.g., ""Senior .NET & Angular Developer"", ""Staff Frontend Engineer — FinTech"", max 50 chars). NEVER use generic headings like ""About the job"" or ""Job Description"".
2. Analyse how closely the candidate's skills match the job requirements. Be precise — not generous.

## Scoring rubric
- 85–100: Candidate has 90%+ of required skills including all critical ones
- 70–84:  Has most required skills; missing only 1–2 secondary skills
- 50–69:  Has core skills but missing some required and/or many preferred ones
- 30–49:  Relevant background but significant skill gaps exist
- 0–29:   Poor fit — multiple critical required skills are absent

## Format
Return ONLY this JSON (no markdown fences, no explanation):
{{
  ""inferredRole"": ""Concise role title from the JD (max 50 chars)"",
  ""matchScore"": <integer 0-100>,
  ""matchedSkills"": [""skills the candidate has that directly appear in the JD""],
  ""missingSkills"": [""required skills from the JD the candidate lacks""],
  ""niceToHaveSkills"": [""preferred/bonus skills from the JD the candidate lacks""],
  ""summary"": ""2–3 sentences: overall fit level, biggest strength, most important gap to close""
}}";

        var result = await _ai.Generate(AiModels.Reasoner, prompt);

        return new JobMatchResult
        {
            InferredRole = ExtractSmartJobTitle(jd, result?["inferredRole"]?.ToString()),
            MatchScore = JsonUtil.Num(result, "matchScore"),
            MatchedSkills = result?["matchedSkills"]?.DeepClone() ?? new JsonArray(),
            MissingSkills = result?["missingSkills"]?.DeepClone() ?? new JsonArray(),
            NiceToHaveSkills = result?["niceToHaveSkills"]?.DeepClone() ?? new JsonArray(),
            Summary = result?["summary"]?.ToString() ?? "",
        };
    }

    private async Task<JobMatchResult> AuditResumeWithoutJd(
        List<string> skills,
        string? resumeSummary,
        string? resumeExperience)
    {
        var summaryText = string.IsNullOrWhiteSpace(resumeSummary)
            ? "(not provided)"
            : resumeSummary.Substring(0, Math.Min(resumeSummary.Length, 600));
        var expText = string.IsNullOrWhiteSpace(resumeExperience)
            ? "(not provided)"
            : resumeExperience.Substring(0, Math.Min(resumeExperience.Length, 1400));

        var prompt = $@"You are a senior engineering hiring manager conducting a standalone resume audit (no job description provided).

## Context
Candidate skills: {string.Join(", ", skills)}
Resume summary: {summaryText}
Experience highlights: {expText}

## Task
1. Infer the candidate's primary target engineering role (e.g., ""Full-Stack Developer (.NET / Angular)"", ""Backend Java Engineer"", ""Frontend React Developer"").
2. Score their overall market readiness / resume strength for that inferred role (0–100). Be realistic and constructive.
3. Highlight their strongest core skills present on the resume (matchedSkills, 4–10 items).
4. Identify high-impact complementary skills commonly expected for that role/level that are missing or under-evidenced (missingSkills, 3–6 items) and optional differentiators (niceToHaveSkills, 2–4 items).

## Scoring rubric
- 85–100: Strong depth, cohesive stack, clear production impact
- 70–84:  Solid market-ready profile; 1–2 complementary gaps to strengthen
- 50–69:  Good foundation; noticeable gaps in ecosystem/testing/cloud/architecture
- 30–49:  Early-stage or fragmented skill profile; needs focused upskilling
- 0–29:   Very sparse evidence of role-ready skills

## Format
Return ONLY this JSON (no markdown fences, no explanation):
{{
  ""inferredRole"": ""Primary target role inferred from resume (max 50 chars)"",
  ""matchScore"": <integer 0-100>,
  ""matchedSkills"": [""candidate's strongest core skills demonstrated on the resume""],
  ""missingSkills"": [""high-impact skills expected for this role that are absent""],
  ""niceToHaveSkills"": [""bonus differentiator skills for this role""],
  ""summary"": ""2–3 sentences: inferred role focus, biggest strength, and top improvement to stand out in interviews""
}}";

        var result = await _ai.Generate(AiModels.Reasoner, prompt);
        var inferredRole = result?["inferredRole"]?.ToString()?.Trim();
        var matched = result?["matchedSkills"]?.DeepClone() as JsonArray;
        if (matched == null || matched.Count == 0)
            matched = new JsonArray(skills.Take(8).Select(s => (JsonNode)JsonValue.Create(s)!).ToArray());

        return new JobMatchResult
        {
            MatchScore = JsonUtil.Num(result, "matchScore"),
            MatchedSkills = matched,
            MissingSkills = result?["missingSkills"]?.DeepClone() ?? new JsonArray(),
            NiceToHaveSkills = result?["niceToHaveSkills"]?.DeepClone() ?? new JsonArray(),
            Summary = result?["summary"]?.ToString() ?? "",
            Method = "resume_audit",
            InferredRole = string.IsNullOrWhiteSpace(inferredRole) ? null : inferredRole,
        };
    }
}
