using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Core;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.Interview;

/// <summary>Port of backend/src/modules/interview/interview.service.ts.</summary>
public class InterviewService
{
    private static readonly Dictionary<string, string> LangNames = new()
    {
        ["hi"] = "Hindi", ["ta"] = "Tamil", ["te"] = "Telugu", ["kn"] = "Kannada", ["mr"] = "Marathi",
    };

    private static readonly Dictionary<string, string> ModeHints = new()
    {
        ["technical"] = "Focus on technical accuracy, depth, and correct terminology.",
        ["behavioral"] = "Focus on STAR structure (Situation, Task, Action, Result).",
        ["system-design"] = "Focus on scalability, trade-offs, and clarity of design decisions.",
    };

    private readonly AiService _ai;
    private readonly AppDbContext _db;
    private readonly ILogger<InterviewService> _logger;

    public InterviewService(AiService ai, AppDbContext db, ILogger<InterviewService> logger)
    {
        _ai = ai;
        _db = db;
        _logger = logger;
    }

    public class GenerateQuestionsResult
    {
        public string Id { get; set; } = "";
        public JsonArray Questions { get; set; } = new();
        public int TotalCount { get; set; }
        public int RequestedCount { get; set; }
        public int MaxAllowed { get; set; }
        public JsonNode SkillsCovered { get; set; } = new JsonArray();

        /// <summary>NestJS response shape: { statusCode, message, data: {...} }.</summary>
        public object ToResponse() => new
        {
            statusCode = 200,
            message = "Questions generated successfully",
            data = new
            {
                id = Id,
                questions = Questions,
                totalCount = TotalCount,
                requestedCount = RequestedCount,
                maxAllowed = MaxAllowed,
                skillsCovered = SkillsCovered,
            },
        };
    }

    public async Task<GenerateQuestionsResult> GenerateQuestions(
        List<string> skills,
        int? count = null,
        string? difficulty = null,
        string? resumeId = null,
        string? sessionId = null)
    {
        if (skills == null || skills.Count == 0)
            throw new BadRequestException("At least one skill is required");

        // ── Enforce count rules ───────────────────────────────────────────────
        var requestedCount = count ?? QuestionDefaults.BaseCount;
        if (requestedCount > QuestionDefaults.AbsoluteMax)
        {
            _logger.LogWarning("[Interview] count {Count} exceeds max {Max}, capping",
                requestedCount, QuestionDefaults.AbsoluteMax);
            requestedCount = QuestionDefaults.AbsoluteMax;
        }

        difficulty ??= "mixed";
        var cleanSkills = skills.Where(s => !string.IsNullOrWhiteSpace(s) && s.Trim().Length > 1).ToList();

        if (string.IsNullOrWhiteSpace(resumeId))
            throw new BadRequestException("ResumeId is required to generate resume-grounded questions");
        var resume = await _db.Resumes.AsNoTracking().FirstOrDefaultAsync(r => r.Id == resumeId);
        if (resume == null) throw new NotFoundException("Resume not found");
        if (string.IsNullOrWhiteSpace(resume.RawText))
            throw new BadRequestException("Resume has no parsed text for question generation");

        _logger.LogInformation("[Interview] generating {Count} questions for skills: {Skills}",
            requestedCount, string.Join(", ", cleanSkills));

        var difficultyInstruction = difficulty == "mixed"
            ? "Split difficulty: 30% easy, 50% medium, 20% hard"
            : $"All questions must be {difficulty} difficulty";

        var prompt = $@"ROLE
You are an expert technical interviewer. Based ONLY on the candidate's actual resume history below, generate {requestedCount} targeted technical and architectural interview questions that probe their real hands-on depth.

CONTEXT
Parsed resume markdown (the only source of candidate facts):
<resume>
{resume.RawText}
</resume>

Skills to prioritize when supported by the resume: {string.Join(", ", cleanSkills)}
Difficulty: {difficultyInstruction}

TASK
Generate exactly {requestedCount} targeted questions. The default request is 8. Every question must be grounded in an actual claim in the parsed resume.

RULES
1. Never ask generic trivia (for example, ""What is OOP?""). Focus on architecture trade-offs, debugging scenarios, and scale limits relevant to the candidate's described work.
2. Every question MUST cite the exact excerpt or claim from the candidate's resume being probed. Copy it into sourceClaim; do not infer experience absent from the resume.
3. Provide 2-3 concrete evaluation criteria that indicate real production experience.
4. Keep each question tied to its targetSkill and the cited sourceClaim.
5. Use only easy, medium, or hard as difficulty.

FORMAT (RCTF)
Return only a JSON object with a questions array and skillsCovered array. Each question object must contain:
category (string), difficulty (string), targetSkill (string), questionText (string), sourceClaim (string), evaluationCriteria (array of strings).
No markdown fences or conversational text.
{{
  ""questions"": [
    {{ ""category"": ""<technical or architectural category>"", ""difficulty"": ""<easy|medium|hard>"", ""targetSkill"": ""<skill evidenced by the resume>"", ""questionText"": ""<specific question>"", ""sourceClaim"": ""<exact resume excerpt>"", ""evaluationCriteria"": [""<production criterion 1>"", ""<production criterion 2>""] }}
  ],
  ""skillsCovered"": [""<skill>""]
}}";

        var spec = new JsonSchemaSpec { Name = "resumeGroundedQuestions" }
            .RequireObjects("questions",
                new[] { "category", "difficulty", "targetSkill", "questionText", "sourceClaim" },
                new[] { "evaluationCriteria" })
            .Require("skillsCovered", JsonSchemaSpec.JKind.Array);
        var result = await _ai.GenerateSchema(AiModels.Question, prompt, spec, temperature: 0.1);
        var questions = result?["questions"] as JsonArray ?? new JsonArray();

        // Keep the existing interview-session contract while retaining the questionText field.
        for (var i = 0; i < questions.Count; i++)
        {
            if (questions[i] is not JsonObject question) continue;
            question["id"] = i + 1;
            question["question"] = question["questionText"]?.DeepClone();
            question["expectedKeyPoints"] = question["evaluationCriteria"]?.DeepClone() ?? new JsonArray();
        }

        // ── Save to database ──────────────────────────────────────────────────
        var saved = new QuestionSet
        {
            ResumeId = resumeId,
            SessionId = sessionId,
            Skills = new JsonArray(cleanSkills.Select(s => (JsonNode)JsonValue.Create(s)!).ToArray()),
            Difficulty = difficulty,
            RequestedCount = requestedCount,
            ActualCount = questions.Count,
            Questions = questions.DeepClone(),
        };
        _db.QuestionSets.Add(saved);
        await _db.SaveChangesAsync();

        _logger.LogInformation("[Interview] saved {Count} questions, id={Id}", questions.Count, saved.Id);

        return new GenerateQuestionsResult
        {
            Id = saved.Id,
            Questions = (JsonArray)questions.DeepClone(),
            TotalCount = questions.Count,
            RequestedCount = requestedCount,
            MaxAllowed = QuestionDefaults.AbsoluteMax,
            SkillsCovered = result?["skillsCovered"]?.DeepClone()
                ?? new JsonArray(cleanSkills.Select(s => (JsonNode)JsonValue.Create(s)!).ToArray()),
        };
    }

    /// <summary>
    /// Phase 14.2 — AI code review for a `coding`-type question. Uses the coding model
    /// (qwen2.5-coder) + schema-enforced output (13.4) so the pane always gets the same shape:
    /// correctness, Big-O time/space, edge cases, issues, improvements, and a cleaner version.
    /// </summary>
    public async Task<object> ReviewCode(string question, string code, string language)
    {
        var prompt = $@"You are a senior engineer reviewing a candidate's solution in a coding interview.

## Question
{question}

## Candidate's solution ({language})
```
{code.Substring(0, Math.Min(code.Length, 5000))}
```

## Task
Review it the way an interviewer would. Be specific and reference the actual code.

## Scoring
- 9–10: correct, optimal complexity, clean and idiomatic
- 7–8:  correct with minor issues or slightly suboptimal
- 5–6:  works but has clear inefficiencies or style problems
- 3–4:  partially correct / has bugs
- 0–2:  incorrect or does not address the problem

## Format
Return ONLY this JSON (no markdown fences):
{{
  ""score"": <integer 0-10>,
  ""correctness"": ""<1–2 sentences: does it solve the problem? name any bug>"",
  ""timeComplexity"": ""<Big-O, e.g. O(n log n)>"",
  ""spaceComplexity"": ""<Big-O, e.g. O(1)>"",
  ""edgeCases"": [""<an edge case it misses or handles>""],
  ""issues"": [""<a concrete bug or code smell>""],
  ""improvements"": [""<a specific, actionable suggestion>""],
  ""improvedCode"": ""<a corrected/cleaner version in {language}, same approach unless it's wrong>""
}}";

        var spec = new JsonSchemaSpec { Name = "codeReview" }
            .Require("score", JsonSchemaSpec.JKind.Number)
            .Require("correctness", JsonSchemaSpec.JKind.String)
            .Require("timeComplexity", JsonSchemaSpec.JKind.String)
            .Require("spaceComplexity", JsonSchemaSpec.JKind.String)
            .Require("edgeCases", JsonSchemaSpec.JKind.Array)
            .Require("issues", JsonSchemaSpec.JKind.Array)
            .Require("improvements", JsonSchemaSpec.JKind.Array)
            .Require("improvedCode", JsonSchemaSpec.JKind.String);

        var raw = await _ai.GenerateSchema(AiModels.Question, prompt, spec);

        return new
        {
            score = Math.Max(0, Math.Min(10, JsonUtil.Num(raw, "score"))),
            correctness = raw?["correctness"]?.ToString() ?? "",
            timeComplexity = raw?["timeComplexity"]?.ToString() ?? "",
            spaceComplexity = raw?["spaceComplexity"]?.ToString() ?? "",
            edgeCases = JsonUtil.StringList(raw?["edgeCases"]),
            issues = JsonUtil.StringList(raw?["issues"]),
            improvements = JsonUtil.StringList(raw?["improvements"]),
            improvedCode = raw?["improvedCode"]?.ToString() ?? "",
            language,
        };
    }

    public async Task<object> EvaluateAnswer(string question, string answer)
    {
        var prompt = $@"You are a technical interview coach providing constructive feedback on a candidate's answer.

## Context
Question: {question}
Candidate's answer: {answer}

## Task
Score the answer and give specific, actionable coaching feedback.

## Scoring rubric
- 9–10: Covers all key concepts with depth and a practical example
- 7–8:  Covers main concepts; minor gaps or could be expressed more clearly
- 5–6:  Understands basics but misses important details or depth
- 3–4:  Partial understanding; significant technical gaps
- 0–2:  Incorrect, irrelevant, or trivially short

## Format
Return ONLY this JSON (no markdown fences):
{{
  ""score"": <integer 0-10>,
  ""feedback"": ""<2 sentences: acknowledge what was correct, then identify the most important gap>"",
  ""improvements"": [""<specific actionable improvement 1>"", ""<specific actionable improvement 2>""]
}}";

        var result = await _ai.Generate(AiModels.Question, prompt);

        return new { statusCode = 200, message = "Evaluation completed", data = result };
    }

    // ── Mock Interview Session ────────────────────────────────────────────────

    public async Task<object> StartSession(
        string? resumeId, string? jobDescription, string mode, string? userId, string? questionSetId)
    {
        // Try to reuse existing questions from a recent QuestionSet for this resume
        JsonArray questions = new();

        if (!string.IsNullOrEmpty(questionSetId))
        {
            var qs = await _db.QuestionSets.AsNoTracking().FirstOrDefaultAsync(q => q.Id == questionSetId);
            questions = qs?.Questions as JsonArray ?? new JsonArray();
        }
        else if (!string.IsNullOrEmpty(resumeId))
        {
            var qs = await _db.QuestionSets.AsNoTracking()
                .Where(q => q.ResumeId == resumeId)
                .OrderByDescending(q => q.CreatedAt)
                .FirstOrDefaultAsync();
            questions = qs?.Questions as JsonArray ?? new JsonArray();
        }

        // Fallback: generate from resume skills
        if (questions.Count == 0 && !string.IsNullOrEmpty(resumeId))
        {
            var resume = await _db.Resumes.AsNoTracking().FirstOrDefaultAsync(r => r.Id == resumeId);
            var skills = JsonUtil.StringList(resume?.Skills);
            if (skills.Count > 0)
            {
                var generated = await GenerateQuestions(skills.Take(8).ToList(), resumeId: resumeId);
                questions = generated.Questions;
            }
        }

        if (questions.Count == 0)
            throw new BadRequestException("No questions available — run the pipeline first or provide a resumeId");

        var session = new InterviewSession
        {
            UserId = userId,
            ResumeId = resumeId,
            Mode = mode,
            Questions = questions.DeepClone(),
            Answers = new JsonArray(),
            Status = "in_progress",
        };
        _db.InterviewSessions.Add(session);
        await _db.SaveChangesAsync();

        _logger.LogInformation("[Session] started id={Id} mode={Mode} questions={Count}",
            session.Id, mode, questions.Count);

        return new
        {
            sessionId = session.Id,
            mode,
            totalQuestions = questions.Count,
            firstQuestion = questions.Count > 0 ? questions[0]?.DeepClone() : null,
            questions = questions.DeepClone(),
        };
    }

    public async Task<object> SubmitSessionAnswer(string sessionId, string? userId, int questionIndex, string answer)
    {
        var session = await _db.InterviewSessions.FirstOrDefaultAsync(s => s.Id == sessionId);
        if (session == null) throw new NotFoundException("Session not found");
        if (session.Status == "completed") throw new BadRequestException("Session already completed");

        var questions = session.Questions as JsonArray ?? new JsonArray();
        if (questionIndex < 0 || questionIndex >= questions.Count)
            throw new BadRequestException($"No question at index {questionIndex}");
        var question = questions[questionIndex]!;

        // Fetch user language preference if authenticated
        var language = "en";
        if (!string.IsNullOrEmpty(userId))
        {
            var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId);
            language = user?.Language ?? "en";
        }

        var keyPoints = string.Join(", ", JsonUtil.StringList(question["expectedKeyPoints"]));
        if (keyPoints.Length == 0) keyPoints = "not specified";

        var langNote = language != "en"
            ? $"\n\nIMPORTANT: Write all fields (feedback, improvements, improvedAnswer) in {LangNames.GetValueOrDefault(language, language)} only."
            : "";

        var prompt = $@"You are a senior technical interview coach evaluating a candidate's performance.

## Context
Interview mode: {session.Mode} — {ModeHints.GetValueOrDefault(session.Mode, "assess accuracy and clarity")}
Question: {question["question"]}
Expected key points: {keyPoints}

Candidate's answer:
""{answer}""

## Task
Score this answer and provide coaching feedback that will help the candidate improve.

## Scoring rubric
- 9–10: Covers all key points with depth, correct terminology, and a concrete example
- 7–8:  Covers most key points; minor gap or slightly shallow on one aspect
- 5–6:  Understands the basics but misses at least one important concept
- 3–4:  Partial understanding; key concepts absent or confused
- 0–2:  Incorrect, off-topic, or far too brief to evaluate

## Format
Return ONLY this JSON (no markdown fences, no extra text):
{{
  ""score"": <integer 0-10>,
  ""feedback"": ""<2–3 sentences: start with what was done well, then identify the most important gap>"",
  ""improvements"": [""<specific actionable improvement 1>"", ""<specific actionable improvement 2>""],
  ""improvedAnswer"": ""<model answer covering all expected key points in 2–4 sentences>""
}}{langNote}";

        var evaluation = await _ai.Generate(AiModels.Question, prompt);

        // Update answers array
        var answers = session.Answers as JsonArray ?? new JsonArray();
        var answerRecord = new JsonObject
        {
            ["questionIndex"] = questionIndex,
            ["questionId"] = question["id"]?.DeepClone(),
            ["question"] = question["question"]?.ToString(),
            ["answer"] = answer,
            ["score"] = JsonUtil.Num(evaluation, "score"),
            ["feedback"] = evaluation?["feedback"]?.ToString() ?? "",
            ["improvements"] = evaluation?["improvements"]?.DeepClone() ?? new JsonArray(),
            ["improvedAnswer"] = evaluation?["improvedAnswer"]?.ToString() ?? "",
        };

        // Upsert by questionIndex
        var newAnswers = new JsonArray();
        var replaced = false;
        foreach (var a in answers)
        {
            if (a?["questionIndex"]?.GetValue<int>() == questionIndex)
            {
                newAnswers.Add(answerRecord.DeepClone());
                replaced = true;
            }
            else newAnswers.Add(a?.DeepClone());
        }
        if (!replaced) newAnswers.Add(answerRecord.DeepClone());

        // Average + completed count exclude skipped markers (Phase 13.5).
        var scored = newAnswers.Where(a => a?["skipped"]?.GetValue<bool>() != true).ToList();
        var completedCount = scored.Count;
        var avgScore = completedCount > 0 ? scored.Sum(a => JsonUtil.Num(a, "score")) / completedCount : 0;

        session.Answers = newAnswers;
        session.CompletedCount = completedCount;
        session.AvgScore = Math.Round(avgScore * 10) / 10;
        await _db.SaveChangesAsync();

        // Adaptive next question (Phase 13.5): difficulty steps with the score.
        var lastScore = JsonUtil.Num(evaluation, "score");
        var served = ServedIndices(newAnswers);
        var (nextIdx, direction) = PickAdaptiveNext(questions, served, DiffLevel(question), lastScore, neutral: false);
        var nextQuestion = nextIdx >= 0 ? questions[nextIdx]?.DeepClone() : null;

        return new
        {
            evaluation = answerRecord,
            nextQuestion,
            nextIndex = nextIdx >= 0 ? nextIdx : (int?)null,
            nextDifficulty = nextIdx >= 0 ? DiffNames[DiffLevel(questions[nextIdx])] : null,
            adaptDirection = direction,          // up | down | same
            isComplete = nextIdx < 0,
        };
    }

    /// <summary>Skip the current question (no evaluation) and adaptively serve the next one.</summary>
    public async Task<object> SkipSessionQuestion(string sessionId, string? userId, int questionIndex)
    {
        var session = await _db.InterviewSessions.FirstOrDefaultAsync(s => s.Id == sessionId);
        if (session == null) throw new NotFoundException("Session not found");
        if (session.Status == "completed") throw new BadRequestException("Session already completed");

        var questions = session.Questions as JsonArray ?? new JsonArray();
        if (questionIndex < 0 || questionIndex >= questions.Count)
            throw new BadRequestException($"No question at index {questionIndex}");
        var question = questions[questionIndex]!;

        // Record a skip marker so the question is treated as "served" but never scored.
        var skipRecord = new JsonObject
        {
            ["questionIndex"] = questionIndex,
            ["question"] = question["question"]?.ToString(),
            ["skipped"] = true,
        };
        var answers = session.Answers as JsonArray ?? new JsonArray();
        var newAnswers = new JsonArray();
        var replaced = false;
        foreach (var a in answers)
        {
            if (a?["questionIndex"]?.GetValue<int>() == questionIndex) { newAnswers.Add(skipRecord.DeepClone()); replaced = true; }
            else newAnswers.Add(a?.DeepClone());
        }
        if (!replaced) newAnswers.Add(skipRecord.DeepClone());
        session.Answers = newAnswers;
        await _db.SaveChangesAsync();

        // Skipping is neutral — keep the current difficulty for the next question.
        var served = ServedIndices(newAnswers);
        var (nextIdx, _) = PickAdaptiveNext(questions, served, DiffLevel(question), 0, neutral: true);
        var nextQuestion = nextIdx >= 0 ? questions[nextIdx]?.DeepClone() : null;

        return new
        {
            skipped = true,
            nextQuestion,
            nextIndex = nextIdx >= 0 ? nextIdx : (int?)null,
            nextDifficulty = nextIdx >= 0 ? DiffNames[DiffLevel(questions[nextIdx])] : null,
            adaptDirection = "same",
            isComplete = nextIdx < 0,
        };
    }

    // ── Adaptive selection helpers (Phase 13.5) ───────────────────────────────

    private static readonly string[] DiffNames = { "easy", "medium", "hard" };

    private static int DiffLevel(JsonNode? q) =>
        (q?["difficulty"]?.ToString()?.ToLowerInvariant()) switch { "easy" => 0, "hard" => 2, _ => 1 };

    private static HashSet<int> ServedIndices(JsonArray answers)
    {
        var set = new HashSet<int>();
        foreach (var a in answers)
            if (a?["questionIndex"] is JsonNode qi && qi.GetValue<int>() is var i) set.Add(i);
        return set;
    }

    /// <summary>
    /// Picks the next unserved question at the difficulty the score calls for:
    /// score ≥ 8 steps up, ≤ 4 steps down, otherwise holds. Falls back to the nearest
    /// available difficulty when the exact level is exhausted. Returns (-1, "") when done.
    /// </summary>
    private static (int index, string direction) PickAdaptiveNext(
        JsonArray questions, HashSet<int> served, int lastLevel, double lastScore, bool neutral)
    {
        var delta = neutral ? 0 : lastScore >= 8 ? 1 : lastScore <= 4 ? -1 : 0;
        var target = Math.Clamp(lastLevel + delta, 0, 2);
        var direction = delta > 0 ? "up" : delta < 0 ? "down" : "same";

        int bestIdx = -1, bestDist = int.MaxValue;
        for (var i = 0; i < questions.Count; i++)
        {
            if (served.Contains(i)) continue;
            var dist = Math.Abs(DiffLevel(questions[i]) - target);
            if (dist < bestDist) { bestDist = dist; bestIdx = i; }   // first-wins keeps original order on ties
        }
        return (bestIdx, bestIdx >= 0 ? direction : "");
    }

    public async Task<object> EndSession(string sessionId)
    {
        var session = await _db.InterviewSessions.FirstOrDefaultAsync(s => s.Id == sessionId);
        if (session == null) throw new NotFoundException("Session not found");

        var answers = session.Answers as JsonArray ?? new JsonArray();
        var scored = answers.Where(a => a?["skipped"]?.GetValue<bool>() != true).ToList();
        var avgScore = scored.Count > 0
            ? scored.Sum(a => JsonUtil.Num(a, "score")) / scored.Count
            : 0;

        session.Status = "completed";
        session.EndedAt = DateTime.UtcNow;
        session.CompletedCount = scored.Count;
        session.AvgScore = Math.Round(avgScore * 10) / 10;
        await _db.SaveChangesAsync();

        return new
        {
            sessionId,
            avgScore = session.AvgScore,
            completedCount = session.CompletedCount,
            totalQuestions = (session.Questions as JsonArray)?.Count ?? 0,
            answers = answers.DeepClone(),
            status = "completed",
        };
    }

    public async Task<InterviewSession> GetSession(string sessionId)
    {
        var session = await _db.InterviewSessions.AsNoTracking().FirstOrDefaultAsync(s => s.Id == sessionId);
        if (session == null) throw new NotFoundException("Session not found");
        return session;
    }

    public async Task<object> GetSessions(string userId)
    {
        return await _db.InterviewSessions.AsNoTracking()
            .Where(s => s.UserId == userId)
            .OrderByDescending(s => s.CreatedAt)
            .Take(50)
            .Select(s => new
            {
                id = s.Id,
                mode = s.Mode,
                avgScore = s.AvgScore,
                completedCount = s.CompletedCount,
                status = s.Status,
                resumeId = s.ResumeId,
                startedAt = s.StartedAt,
                endedAt = s.EndedAt,
                createdAt = s.CreatedAt,
            })
            .ToListAsync();
    }
}
