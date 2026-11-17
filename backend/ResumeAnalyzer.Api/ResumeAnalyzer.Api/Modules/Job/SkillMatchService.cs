using System.Text.Json.Nodes;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Core;
using ResumeAnalyzer.Api.Core.Rag;

namespace ResumeAnalyzer.Api.Modules.Job;

/// <summary>
/// Phase 13.3 — deterministic skill-match pre-pass. The LLM extracts the JD's discrete
/// requirements (with the exact evidence phrase + how critical each is), then EMBEDDINGS
/// decide overlap: a JD skill is "matched" only if the candidate has a skill that is an
/// exact hit or exceeds a cosine-similarity threshold. This removes the LLM's freedom to
/// hand-wave the match score — overlap is computed, the LLM only reasons about criticality.
/// Returns null on any failure so the caller falls back to the pure-LLM match.
/// </summary>
public class SkillMatchService
{
    // Scoring weight per criticality label (missing high-criticality skills cost the most).
    private static readonly Dictionary<string, double> Weights = new(StringComparer.OrdinalIgnoreCase)
    { ["critical"] = 3.0, ["high"] = 2.0, ["medium"] = 1.3, ["low"] = 0.5 };

    private readonly AiService _ai;
    private readonly EmbeddingService _embed;
    private readonly IConfiguration _config;
    private readonly ILogger<SkillMatchService> _logger;

    public SkillMatchService(AiService ai, EmbeddingService embed, IConfiguration config, ILogger<SkillMatchService> logger)
    {
        _ai = ai;
        _embed = embed;
        _config = config;
        _logger = logger;
    }

    public bool Enabled => _config.GetValue("Rag:Enabled", true);
    private double Threshold => _config.GetValue("Rag:SkillMatchThreshold", 0.62);

    private record JdSkill(string Name, string Evidence, string Importance, string Criticality);

    public async Task<JobMatchResult?> Analyze(List<string> candidateSkills, string jobDescription)
    {
        if (!Enabled) return null;
        try
        {
            var jdSkills = await ExtractJdSkills(jobDescription);
            if (jdSkills.Count == 0) return null;   // nothing to match on → let caller use the LLM path

            var candTexts = candidateSkills
                .Where(s => !string.IsNullOrWhiteSpace(s))
                .Select(s => s.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();

            var candVecs = candTexts.Count > 0
                ? await _embed.EmbedBatch(candTexts, EmbedKind.Passage)
                : new List<float[]>();
            var jdVecs = await _embed.EmbedBatch(jdSkills.Select(j => j.Name).ToList(), EmbedKind.Passage);

            var matched = new JsonArray();
            var missingNames = new List<string>();
            var gaps = new JsonArray();          // missing REQUIRED skills, with priority + evidence
            var niceToHave = new JsonArray();    // missing PREFERRED skills
            double weightTotal = 0, weightMatched = 0;

            for (var i = 0; i < jdSkills.Count; i++)
            {
                var jd = jdSkills[i];
                var weight = Weights.GetValueOrDefault(jd.Criticality, 1.0);
                weightTotal += weight;

                var (isMatched, bestSim, bestCand) = BestMatch(jd.Name, candTexts, candVecs, i < jdVecs.Count ? jdVecs[i] : Array.Empty<float>());

                if (isMatched)
                {
                    weightMatched += weight;
                    matched.Add(jd.Name);
                }
                else if (jd.Importance.Equals("preferred", StringComparison.OrdinalIgnoreCase))
                {
                    niceToHave.Add(jd.Name);
                }
                else
                {
                    missingNames.Add(jd.Name);
                    gaps.Add(new JsonObject
                    {
                        ["skill"] = jd.Name,
                        ["priority"] = jd.Criticality,
                        ["evidence"] = jd.Evidence,
                        ["closestHave"] = string.IsNullOrEmpty(bestCand) ? null : bestCand,
                        ["similarity"] = Math.Round(bestSim, 3),
                    });
                }
            }

            var score = weightTotal > 0 ? (int)Math.Round(100 * weightMatched / weightTotal) : 0;

            return new JobMatchResult
            {
                MatchScore = score,
                MatchedSkills = matched,
                MissingSkills = new JsonArray(missingNames.Select(n => (JsonNode)JsonValue.Create(n)!).ToArray()),
                NiceToHaveSkills = niceToHave,
                Summary = BuildSummary(score, matched.Count, jdSkills.Count, gaps),
                Gaps = gaps,
                Method = "grounded",
            };
        }
        catch (Exception ex)
        {
            _logger.LogWarning("[SkillMatch] grounded analyze failed, falling back to LLM: {Msg}", ex.Message);
            return null;
        }
    }

    // ── JD skill extraction (the one LLM step — criticality reasoning) ─────────

    private async Task<List<JdSkill>> ExtractJdSkills(string jobDescription)
    {
        var prompt = $@"You are a technical recruiter breaking a job description into its discrete requirements.

## Job description (first 3000 chars)
{jobDescription.Substring(0, Math.Min(jobDescription.Length, 3000))}

## Task
List every distinct skill, technology, tool, or concrete requirement mentioned. For each, decide how
important it is to THIS role and quote the evidence from the JD.

## Rules
- name: the canonical skill/tool (e.g. ""React"", ""AWS"", ""CI/CD"", ""distributed systems""). One concept each.
- evidence: the exact short phrase from the JD (<= 12 words) that mentions it.
- importance: ""required"" (must-have / essential / listed as a core responsibility) or ""preferred"" (nice-to-have / bonus / a plus).
- criticality: for required → ""critical"" (emphasised, repeated, or core), ""high"" (clearly required), ""medium"" (required but secondary). For preferred → ""low"".
- Only real skills/tools/requirements — never soft filler (""team player"", ""fast-paced"").

## Format
Return ONLY JSON (no fences): {{ ""skills"": [ {{ ""name"": ""React"", ""evidence"": ""3+ years of React"", ""importance"": ""required"", ""criticality"": ""critical"" }} ] }}
List at most 15, most important first.";

        // Schema-enforced (13.4): guarantees the { skills: [{name,evidence,importance,criticality}] } shape.
        var spec = new JsonSchemaSpec { Name = "jdSkills" }
            .Require("skills", JsonSchemaSpec.JKind.Array,
                new[] { "name", "evidence", "importance", "criticality" });
        var raw = await _ai.GenerateSchema(AiModels.Parser, prompt, spec);
        var result = new List<JdSkill>();
        if (raw?["skills"] is not JsonArray arr) return result;

        foreach (var s in arr)
        {
            var name = s?["name"]?.ToString()?.Trim();
            if (string.IsNullOrWhiteSpace(name)) continue;
            var importance = s?["importance"]?.ToString()?.Trim().ToLowerInvariant() ?? "required";
            var criticality = s?["criticality"]?.ToString()?.Trim().ToLowerInvariant() ?? "medium";
            if (importance != "preferred") importance = "required";
            if (!Weights.ContainsKey(criticality)) criticality = importance == "preferred" ? "low" : "medium";

            result.Add(new JdSkill(name, s?["evidence"]?.ToString()?.Trim() ?? "", importance, criticality));
        }
        // De-dupe by name (LLMs sometimes repeat).
        return result
            .GroupBy(r => r.Name, StringComparer.OrdinalIgnoreCase)
            .Select(g => g.First())
            .ToList();
    }

    // ── Deterministic matching ────────────────────────────────────────────────

    private (bool matched, double bestSim, string bestCand) BestMatch(
        string jdName, List<string> candTexts, List<float[]> candVecs, float[] jdVec)
    {
        // Exact (case-insensitive) hit is an unambiguous match — cheaper and avoids the
        // "Java" vs "JavaScript" substring trap, so we never do substring matching.
        foreach (var c in candTexts)
            if (c.Equals(jdName, StringComparison.OrdinalIgnoreCase))
                return (true, 1.0, c);

        if (jdVec.Length == 0 || candVecs.Count == 0) return (false, 0, "");

        double bestSim = 0;
        var bestCand = "";
        for (var j = 0; j < candVecs.Count && j < candTexts.Count; j++)
        {
            var sim = Cosine(jdVec, candVecs[j]);
            if (sim > bestSim) { bestSim = sim; bestCand = candTexts[j]; }
        }
        return (bestSim >= Threshold, bestSim, bestCand);
    }

    private static double Cosine(float[] a, float[] b)
    {
        if (a.Length == 0 || b.Length == 0 || a.Length != b.Length) return 0;
        double dot = 0, na = 0, nb = 0;
        for (var i = 0; i < a.Length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
        if (na == 0 || nb == 0) return 0;
        return dot / (Math.Sqrt(na) * Math.Sqrt(nb));
    }

    private static string BuildSummary(int score, int matched, int total, JsonArray gaps)
    {
        var band = score >= 80 ? "Strong match" : score >= 60 ? "Good match" : score >= 40 ? "Partial match" : "Weak match";
        var topGaps = gaps
            .Where(g => (g?["priority"]?.ToString() ?? "") is "critical" or "high")
            .Select(g => g?["skill"]?.ToString())
            .Where(s => !string.IsNullOrEmpty(s))
            .Take(3)
            .ToList();

        var s = $"{band} — you cover {matched} of {total} key requirements ({score}%).";
        if (topGaps.Count > 0) s += $" Most important gaps to close: {string.Join(", ", topGaps)}.";
        else if (score >= 80) s += " No critical gaps stand out.";
        return s;
    }
}
