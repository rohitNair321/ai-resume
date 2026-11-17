using System.Text.Json.Nodes;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Core;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.Job;

/// <summary>
/// Port of backend/src/modules/job/evaluator/evaluator.service.ts.
/// Not wired to a controller in the NestJS app either — kept for parity.
/// </summary>
public class EvaluatorService
{
    private readonly AiService _ai;
    private readonly AppDbContext _db;
    private readonly ILogger<EvaluatorService> _logger;

    public EvaluatorService(AiService ai, AppDbContext db, ILogger<EvaluatorService> logger)
    {
        _ai = ai;
        _db = db;
        _logger = logger;
    }

    public async Task<JsonNode> Evaluate(List<string> skills, string jobDescription, string? resumeId = null)
    {
        _logger.LogInformation("[Evaluator] scoring {Count} skills against JD", skills.Count);

        var prompt = $@"
You are an expert technical recruiter and career advisor.

Evaluate the candidate's fit for this job strictly based on skill overlap.

Candidate Skills:
{string.Join(", ", skills)}

Job Description:
{jobDescription.Substring(0, Math.Min(jobDescription.Length, 3000))}

Return ONLY this JSON:
{{
  ""matchScore"": 85,
  ""matchLevel"": ""excellent | good | partial | weak"",
  ""matchedSkills"": [""skill1"", ""skill2""],
  ""missingSkills"": [""missing1"", ""missing2""],
  ""niceToHaveSkills"": [""skill3""],
  ""summary"": ""2-3 sentence factual assessment"",
  ""recommendation"": ""apply | apply with gaps | upskill first | not a fit"",
  ""upskillPlan"": [
    {{
      ""skill"": ""missing skill"",
      ""priority"": ""high | medium | low"",
      ""estimatedWeeks"": 4,
      ""resources"": [""resource1"", ""resource2""]
    }}
  ],
  ""interviewReadiness"": {{
    ""score"": 70,
    ""strongAreas"": [""area1""],
    ""weakAreas"": [""area2""],
    ""focusTopics"": [""topic1"", ""topic2""]
  }}
}}

Rules:
- matchScore is 0-100 based ONLY on skill overlap percentage
- matchLevel: excellent=80+, good=60-79, partial=40-59, weak<40
- missingSkills must be real technical skills mentioned in the JD
- upskillPlan only for high-priority missing skills (max 5)
- interviewReadiness.score reflects how ready they are for technical rounds
";

        var result = await _ai.Generate(AiModels.Reasoner, prompt);

        var saved = new JobEvaluation
        {
            ResumeId = resumeId,
            JobDescription = jobDescription.Substring(0, Math.Min(jobDescription.Length, 5000)),
            MatchScore = JsonUtil.Num(result, "matchScore"),
            MatchLevel = result?["matchLevel"]?.ToString() ?? "weak",
            MatchedSkills = result?["matchedSkills"]?.DeepClone() ?? new JsonArray(),
            MissingSkills = result?["missingSkills"]?.DeepClone() ?? new JsonArray(),
            NiceToHaveSkills = result?["niceToHaveSkills"]?.DeepClone() ?? new JsonArray(),
            Summary = result?["summary"]?.ToString() ?? "",
            Recommendation = result?["recommendation"]?.ToString() ?? "not a fit",
            UpskillPlan = result?["upskillPlan"]?.DeepClone() ?? new JsonArray(),
            InterviewReadiness = result?["interviewReadiness"]?.DeepClone() ?? new JsonObject(),
        };
        _db.JobEvaluations.Add(saved);
        await _db.SaveChangesAsync();

        _logger.LogInformation("[Evaluator] score={Score} saved id={Id}", saved.MatchScore, saved.Id);

        var output = result?.DeepClone() as JsonObject ?? new JsonObject();
        output["id"] = saved.Id;
        return output;
    }
}
