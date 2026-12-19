using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Core;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.Gap;

public class GapAnalysisResult
{
    public string Id { get; set; } = "";
    public JsonNode Blocking { get; set; } = new JsonArray();
    public JsonNode NiceToHave { get; set; } = new JsonArray();
    public string Summary { get; set; } = "";
    public int ReadinessScore { get; set; }
}

/// <summary>Port of backend/src/modules/gap/gap.service.ts (Phase 8 — Core Loop).</summary>
public class GapService
{
    private static readonly string[] Priorities = { "critical", "high", "medium" };

    private readonly AppDbContext _db;
    private readonly AiService _ai;
    private readonly ILogger<GapService> _logger;

    public GapService(AppDbContext db, AiService ai, ILogger<GapService> logger)
    {
        _db = db;
        _ai = ai;
        _logger = logger;
    }

    // ── Gap Analysis (auto-runs in SSE pipeline step 4) ───────────────────────

    public async Task<GapAnalysisResult> AnalyzeGaps(
        string? resumeId, string? userId, string? chatSessionId,
        List<string> matchedSkills, List<string> missingSkills, string jobDescription)
    {
        var hasJd = !string.IsNullOrWhiteSpace(jobDescription);
        var prompt = hasJd
            ? $@"You are a senior technical recruiter with 10+ years screening candidates for software engineering roles.

## Context
Candidate's matched skills (already has): {(matchedSkills.Count > 0 ? string.Join(", ", matchedSkills.Take(12)) : "none listed")}
Candidate's missing skills (does not have): {(missingSkills.Count > 0 ? string.Join(", ", missingSkills.Take(12)) : "none listed")}

Job description (first 1200 chars):
{jobDescription.Substring(0, Math.Min(jobDescription.Length, 1200))}

## Task
Classify each missing skill by how critical it is to THIS specific role. Base your classification strictly on the JD text.

## Classification rules
- blocking: skills explicitly required (""must have"", ""required"", listed in core responsibilities) — candidate WOULD BE REJECTED without them
  - priority ""critical"": listed ≥2x or described as ""essential"" / ""must-have"" / ""core""
  - priority ""high"": listed once as required; >50% rejection risk if absent
  - priority ""medium"": listed as required but candidate has closely related experience
- niceToHave: described as ""preferred"", ""bonus"", ""a plus"", ""nice to have"", OR not in JD but broadly useful

## Readiness score calibration
- 85–100: Has all critical skills; only minor or nice-to-have gaps remain
- 65–84:  Has most required skills; 1–2 medium-priority gaps
- 45–64:  Missing at least one high-priority skill; visible preparation needed
- 25–44:  Missing multiple required skills; significant upskilling required
- 0–24:   Critical skills absent; role likely out of reach without major preparation

## Format
Return ONLY valid JSON (no markdown fences, no explanation):
{{
  ""blocking"": [
    {{ ""skill"": ""React"", ""reason"": ""Core requirement mentioned 3x in JD"", ""priority"": ""critical"" }}
  ],
  ""niceToHave"": [
    {{ ""skill"": ""GraphQL"", ""reason"": ""Mentioned as bonus; not listed as required"" }}
  ],
  ""summary"": ""2–3 sentences: current readiness level, most important gap, and realistic preparation timeline"",
  ""readinessScore"": <integer 0-100>
}}

Limits: 2–6 blocking skills, 1–4 niceToHave skills maximum. Keep each reason under 12 words."
            : $@"You are a senior engineering hiring manager reviewing a candidate's standalone resume (no specific job description provided).

## Context
Candidate's strongest skills: {(matchedSkills.Count > 0 ? string.Join(", ", matchedSkills.Take(12)) : "none listed")}
Potential growth areas to strengthen: {(missingSkills.Count > 0 ? string.Join(", ", missingSkills.Take(12)) : "none listed")}

## Task
Prioritize the growth areas by how much they affect technical interview readiness for the candidate's core stack.

## Classification rules
- blocking: high-leverage skills frequently tested in interviews for this stack (priority: ""critical"", ""high"", or ""medium"")
- niceToHave: helpful differentiators that boost senior positioning

## Format
Return ONLY valid JSON (no markdown fences, no explanation):
{{
  ""blocking"": [
    {{ ""skill"": ""System Design"", ""reason"": ""Core interview round for mid-to-senior roles"", ""priority"": ""high"" }}
  ],
  ""niceToHave"": [
    {{ ""skill"": ""OpenTelemetry"", ""reason"": ""Strong observability differentiator in production roles"" }}
  ],
  ""summary"": ""2–3 sentences: overall interview readiness, top skill to sharpen next, and suggested focus"",
  ""readinessScore"": <integer 0-100>
}}

Limits: 2–5 blocking skills, 1–4 niceToHave skills maximum. Keep each reason under 12 words.";

        var blocking = new JsonArray();
        var niceToHave = new JsonArray();
        var summary = "Gap analysis unavailable — please review missing skills manually.";
        var readinessScore = Math.Max(0, Math.Min(100,
            (int)Math.Round(matchedSkills.Count / (double)(matchedSkills.Count + missingSkills.Count + 1) * 100)));

        try
        {
            var raw = await _ai.Generate(AiModels.Reasoner, prompt);

            if (raw?["blocking"] is JsonArray rawBlocking)
            {
                foreach (var b in rawBlocking)
                {
                    var skill = b?["skill"]?.ToString() ?? "";
                    if (skill.Length == 0) continue;
                    var priority = b?["priority"]?.ToString() ?? "";
                    blocking.Add(new JsonObject
                    {
                        ["skill"] = skill,
                        ["reason"] = b?["reason"]?.ToString() ?? "",
                        ["priority"] = Priorities.Contains(priority) ? priority : "medium",
                    });
                }
            }

            if (raw?["niceToHave"] is JsonArray rawNice)
            {
                foreach (var n in rawNice)
                {
                    var skill = n?["skill"]?.ToString() ?? "";
                    if (skill.Length == 0) continue;
                    niceToHave.Add(new JsonObject
                    {
                        ["skill"] = skill,
                        ["reason"] = n?["reason"]?.ToString() ?? "",
                    });
                }
            }

            if (raw?["summary"] is JsonValue s && s.TryGetValue<string>(out var sv)) summary = sv;
            var rs = JsonUtil.Num(raw, "readinessScore", -1);
            if (rs >= 0) readinessScore = Math.Max(0, Math.Min(100, (int)Math.Round(rs)));
        }
        catch (Exception ex)
        {
            _logger.LogWarning("[GapService] AI gap analysis failed: {Msg}", ex.Message);
            // Fallback: classify all missing skills as medium-priority blocking
            foreach (var s in missingSkills.Take(5))
            {
                blocking.Add(new JsonObject
                {
                    ["skill"] = s,
                    ["reason"] = "Listed as required skill in job description",
                    ["priority"] = "medium",
                });
            }
        }

        var record = new GapAnalysis
        {
            UserId = userId,
            ResumeId = resumeId,
            ChatSessionId = chatSessionId,
            Blocking = blocking,
            NiceToHave = niceToHave,
            Summary = summary,
            ReadinessScore = readinessScore,
        };
        _db.GapAnalyses.Add(record);
        await _db.SaveChangesAsync();

        // Link the gap analysis back to the chat session
        if (chatSessionId != null)
        {
            try
            {
                await _db.ChatSessions.Where(c => c.Id == chatSessionId)
                    .ExecuteUpdateAsync(s => s.SetProperty(c => c.GapAnalysisId, record.Id));
            }
            catch { }
        }

        return new GapAnalysisResult
        {
            Id = record.Id,
            Blocking = blocking.DeepClone(),
            NiceToHave = niceToHave.DeepClone(),
            Summary = summary,
            ReadinessScore = readinessScore,
        };
    }

    private async Task<bool> IsGapOwnerAsync(GapAnalysis gap, string userId)
    {
        if (gap.UserId == userId) return true;
        if (!string.IsNullOrEmpty(gap.UserId)) return false;

        // Heal legacy pre-P0 or guest-upgraded GapAnalysis rows that have UserId == null
        // while remaining strictly fail-closed via owned parent Resume or ChatSession.
        if (!string.IsNullOrEmpty(gap.ResumeId) &&
            await _db.Resumes.AsNoTracking().AnyAsync(r => r.Id == gap.ResumeId && r.UserId == userId))
            return true;

        if (!string.IsNullOrEmpty(gap.ChatSessionId) &&
            await _db.ChatSessions.AsNoTracking().AnyAsync(c => c.Id == gap.ChatSessionId && c.UserId == userId))
            return true;

        return false;
    }

    // ── Gap Practice ──────────────────────────────────────────────────────────

    public async Task<object> StartGapPractice(string gapAnalysisId, string userId)
    {
        var gap = await _db.GapAnalyses
            .Include(g => g.PracticeSession)
            .FirstOrDefaultAsync(g => g.Id == gapAnalysisId);
        if (gap == null) throw new NotFoundException("Gap analysis not found");
        if (!await IsGapOwnerAsync(gap, userId)) throw new ForbiddenException();

        // Return existing session if it exists
        if (gap.PracticeSession != null)
        {
            var answers = await _db.GapAnswers.AsNoTracking()
                .Where(a => a.PracticeSessionId == gap.PracticeSession.Id)
                .OrderBy(a => a.CreatedAt).ToListAsync();
            return ToSessionResult(gap.PracticeSession, answers);
        }

        var skills = new List<string>();
        if (gap.Blocking is JsonArray blockingArr)
        {
            foreach (var b in blockingArr.Take(5))
            {
                var s = b?["skill"]?.ToString();
                if (!string.IsNullOrEmpty(s)) skills.Add(s);
            }
        }

        if (skills.Count == 0) throw new NotFoundException("No blocking skills found to practice");

        var prompt = $@"You are a technical interview coach crafting targeted practice questions to close specific skill gaps.

## Context
Skills the candidate must improve (ranked by priority):
{string.Join("\n", skills.Select((s, i) => $"{i + 1}. {s}"))}

## Task
Generate 1–2 practice questions per skill (maximum 8 total) that directly address the gaps.

## Rules
- Questions must be practical and applied — not trivia or pure definitions
- Mix question types: at least one conceptual and one scenario/practical per skill if you have 2 questions
- Calibrate to mid-level interview difficulty (not too easy, not obscure edge cases)
- expectedKeyPoints: 2–4 specific technical concepts a strong answer must include

## Format
Return ONLY valid JSON (no markdown fences, no explanation):
{{
  ""questions"": [
    {{
      ""skill"": ""<exact skill name from the list>"",
      ""question"": ""<the practice question>"",
      ""expectedKeyPoints"": [""<key concept 1>"", ""<key concept 2>"", ""<key concept 3>""]
    }}
  ]
}}";

        var questions = new JsonArray();
        try
        {
            var raw = await _ai.Generate(AiModels.Question, prompt);
            if (raw?["questions"] is JsonArray rawQuestions)
            {
                foreach (var q in rawQuestions)
                {
                    var questionText = q?["question"]?.ToString() ?? "";
                    if (questionText.Length == 0) continue;
                    questions.Add(new JsonObject
                    {
                        ["skill"] = q?["skill"]?.ToString() ?? skills[0],
                        ["question"] = questionText,
                        ["expectedKeyPoints"] = q?["expectedKeyPoints"]?.DeepClone() ?? new JsonArray(),
                    });
                }
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning("[GapService] Question generation failed: {Msg}", ex.Message);
        }

        if (questions.Count == 0)
        {
            // Fallback: generic questions per skill
            foreach (var s in skills)
            {
                questions.Add(new JsonObject
                {
                    ["skill"] = s,
                    ["question"] = $"Explain your understanding of {s} and give a practical example of how you'd use it.",
                    ["expectedKeyPoints"] = new JsonArray("definition", "practical use", "example"),
                });
            }
        }

        var session = new GapPracticeSession
        {
            UserId = userId,
            GapAnalysisId = gapAnalysisId,
            Questions = questions,
            Status = "in_progress",
        };
        _db.GapPracticeSessions.Add(session);
        await _db.SaveChangesAsync();

        return ToSessionResult(session, new List<GapAnswer>());
    }

    public async Task<object> EvaluateGapAnswer(string practiceSessionId, int questionIndex, string answer, string userId)
    {
        var session = await _db.GapPracticeSessions
            .Include(s => s.Answers)
            .FirstOrDefaultAsync(s => s.Id == practiceSessionId);
        if (session == null) throw new NotFoundException("Practice session not found");
        if (session.UserId != userId) throw new ForbiddenException();

        var questions = session.Questions as JsonArray ?? new JsonArray();
        if (questionIndex < 0 || questionIndex >= questions.Count)
            throw new NotFoundException($"Question at index {questionIndex} not found");
        var q = questions[questionIndex]!;

        var keyPoints = string.Join(", ", JsonUtil.StringList(q["expectedKeyPoints"]));

        var prompt = $@"You are a technical interview coach evaluating a candidate's practice answer.

## Context
Skill being tested: {q["skill"]}
Question: {q["question"]}
Expected key concepts in a strong answer: {keyPoints}

Candidate's answer:
""{answer.Substring(0, Math.Min(answer.Length, 1500))}""

## Task
Score the answer honestly and give coaching feedback to help the candidate improve.

## Scoring rubric
- 9–10: Covers all expected concepts with clear explanation and a practical example
- 7–8:  Covers most concepts; one gap or could be expressed more precisely
- 5–6:  Understands basics but misses at least one important concept
- 3–4:  Partial understanding; expected concepts are absent or confused
- 0–2:  Incorrect, off-topic, or too brief to assess

## Format
Return ONLY valid JSON (no markdown fences):
{{
  ""score"": <integer 0-10>,
  ""feedback"": ""<1–2 sentences: acknowledge what was correct, then identify the most important missing concept>"",
  ""improvedAnswer"": ""<model answer that covers ALL expected key concepts, written in 3–5 clear sentences>""
}}";

        double score = 0;
        var feedback = "Unable to evaluate answer — please try again.";
        string? improvedAnswer = null;

        try
        {
            var raw = await _ai.Generate(AiModels.Question, prompt);
            score = Math.Max(0, Math.Min(10, JsonUtil.Num(raw, "score")));
            if (raw?["feedback"] is JsonValue f && f.TryGetValue<string>(out var fv)) feedback = fv;
            if (raw?["improvedAnswer"] is JsonValue ia && ia.TryGetValue<string>(out var iav)) improvedAnswer = iav;
        }
        catch (Exception ex)
        {
            _logger.LogWarning("[GapService] Answer evaluation failed: {Msg}", ex.Message);
        }

        // Save the answer
        var savedAnswer = new GapAnswer
        {
            PracticeSessionId = practiceSessionId,
            UserId = userId,
            Skill = q["skill"]?.ToString() ?? "",
            Question = q["question"]?.ToString() ?? "",
            Answer = answer.Substring(0, Math.Min(answer.Length, 5000)),
            Score = score,
            Feedback = feedback,
            ImprovedAnswer = improvedAnswer,
        };
        _db.GapAnswers.Add(savedAnswer);

        // Update session stats
        var allScores = session.Answers.Select(a => a.Score).Append(score).ToList();
        var completedCount = allScores.Count;
        var avgScore = allScores.Sum() / completedCount;
        var sessionComplete = completedCount >= questions.Count;

        session.CompletedCount = completedCount;
        session.AvgScore = Math.Round(avgScore * 10) / 10;
        session.Status = sessionComplete ? "completed" : "in_progress";
        await _db.SaveChangesAsync();

        // Update readiness score on the parent GapAnalysis
        if (sessionComplete && avgScore > 0)
        {
            try
            {
                var gap = await _db.GapAnalyses.FirstOrDefaultAsync(g => g.Id == session.GapAnalysisId);
                if (gap != null)
                {
                    var improvement = (int)Math.Round(avgScore * 2); // score 8/10 → +16 pts
                    gap.ReadinessScore = Math.Min(100, gap.ReadinessScore + improvement);
                    await _db.SaveChangesAsync();
                }
            }
            catch { }
        }

        return new
        {
            id = savedAnswer.Id,
            score,
            feedback,
            improvedAnswer,
            completedCount,
            avgScore = Math.Round(avgScore * 10) / 10,
            sessionComplete,
        };
    }

    // ── Getters ───────────────────────────────────────────────────────────────

    public async Task<object> GetGapAnalysis(string id, string userId)
    {
        var gap = await _db.GapAnalyses.AsNoTracking()
            .Include(g => g.PracticeSession)
            .FirstOrDefaultAsync(g => g.Id == id);
        if (gap == null) throw new NotFoundException("Gap analysis not found");
        if (!await IsGapOwnerAsync(gap, userId)) throw new ForbiddenException();

        object? practiceSession = null;
        if (gap.PracticeSession != null)
        {
            var answers = await _db.GapAnswers.AsNoTracking()
                .Where(a => a.PracticeSessionId == gap.PracticeSession.Id)
                .OrderBy(a => a.CreatedAt).ToListAsync();
            practiceSession = ToSessionResult(gap.PracticeSession, answers);
        }

        return new
        {
            id = gap.Id,
            userId = gap.UserId,
            chatSessionId = gap.ChatSessionId,
            resumeId = gap.ResumeId,
            blocking = gap.Blocking,
            niceToHave = gap.NiceToHave,
            summary = gap.Summary,
            readinessScore = gap.ReadinessScore,
            createdAt = gap.CreatedAt,
            practiceSession,
        };
    }

    public async Task<object> GetGapPracticeSession(string id, string userId)
    {
        var session = await _db.GapPracticeSessions.AsNoTracking().FirstOrDefaultAsync(s => s.Id == id);
        if (session == null) throw new NotFoundException("Practice session not found");
        if (session.UserId != userId) throw new ForbiddenException();

        var answers = await _db.GapAnswers.AsNoTracking()
            .Where(a => a.PracticeSessionId == id)
            .OrderBy(a => a.CreatedAt).ToListAsync();
        return ToSessionResult(session, answers);
    }

    /// <summary>Overall readiness score across recent gap analyses for this user.</summary>
    public async Task<object> GetReadinessScore(string userId)
    {
        var recent = await _db.GapAnalyses.AsNoTracking()
            .Where(g => g.UserId == userId)
            .OrderByDescending(g => g.CreatedAt)
            .Take(5)
            .Select(g => g.ReadinessScore)
            .ToListAsync();

        if (recent.Count == 0) return new { score = 0, analyses = 0 };
        return new { score = (int)Math.Round(recent.Average()), analyses = recent.Count };
    }

    // ── Private helpers ───────────────────────────────────────────────────────

    private static object ToSessionResult(GapPracticeSession session, List<GapAnswer> answers) => new
    {
        id = session.Id,
        gapAnalysisId = session.GapAnalysisId,
        questions = session.Questions,
        status = session.Status,
        avgScore = session.AvgScore,
        completedCount = session.CompletedCount,
        answers,
    };
}
