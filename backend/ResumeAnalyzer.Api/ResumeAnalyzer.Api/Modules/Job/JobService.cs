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

    // Phase 13.3 — per-gap criticality + JD evidence quotes; "method" = grounded | llm.
    public JsonNode Gaps { get; set; } = new JsonArray();
    public string Method { get; set; } = "llm";

    public object ToData() => new
    {
        matchScore = MatchScore,
        matchedSkills = MatchedSkills,
        missingSkills = MissingSkills,
        niceToHaveSkills = NiceToHaveSkills,
        summary = Summary,
        gaps = Gaps,
        method = Method,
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

    public async Task<JobMatchResult> MatchJob(List<string> skills, string jobDescription, string? resumeId = null)
    {
        // Try the deterministic embedding pre-pass first; falls through to pure-LLM if RAG is disabled.
        var grounded = await _skillMatch.Analyze(skills, jobDescription);
        if (grounded != null)
        {
            _logger.LogInformation("[JobMatch] grounded score={Score} matched={M} gaps={G}",
                grounded.MatchScore, (grounded.MatchedSkills as JsonArray)?.Count, (grounded.Gaps as JsonArray)?.Count);
            return grounded;
        }

        var prompt = $@"You are a senior technical recruiter scoring a candidate's fit for a job opening.

## Context
Candidate skills: {string.Join(", ", skills)}

Job description:
{jobDescription.Substring(0, Math.Min(jobDescription.Length, 3000))}

## Task
Analyse how closely the candidate's skills match the job requirements. Be precise — not generous.

## Scoring rubric
- 85–100: Candidate has 90%+ of required skills including all critical ones
- 70–84:  Has most required skills; missing only 1–2 secondary skills
- 50–69:  Has core skills but missing some required and/or many preferred ones
- 30–49:  Relevant background but significant skill gaps exist
- 0–29:   Poor fit — multiple critical required skills are absent

## Format
Return ONLY this JSON (no markdown fences, no explanation):
{{
  ""matchScore"": <integer 0-100>,
  ""matchedSkills"": [""skills the candidate has that directly appear in the JD""],
  ""missingSkills"": [""required skills from the JD the candidate lacks""],
  ""niceToHaveSkills"": [""preferred/bonus skills from the JD the candidate lacks""],
  ""summary"": ""2–3 sentences: overall fit level, biggest strength, most important gap to close""
}}";

        var result = await _ai.Generate(AiModels.Reasoner, prompt);

        return new JobMatchResult
        {
            MatchScore = JsonUtil.Num(result, "matchScore"),
            MatchedSkills = result?["matchedSkills"]?.DeepClone() ?? new JsonArray(),
            MissingSkills = result?["missingSkills"]?.DeepClone() ?? new JsonArray(),
            NiceToHaveSkills = result?["niceToHaveSkills"]?.DeepClone() ?? new JsonArray(),
            Summary = result?["summary"]?.ToString() ?? "",
        };
    }
}
