using System.Security.Cryptography;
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
        ["coding"] = "Focus on algorithmic correctness, Big-O time/space complexity, edge cases, and clean idiomatic code.",
    };

    private static readonly HashSet<string> AllowedLanguages = new(StringComparer.OrdinalIgnoreCase)
    {
        "javascript", "typescript", "python", "java", "csharp", "cpp", "go", "rust", "sql",
    };

    public static string NormalizeMode(string? mode)
    {
        var m = (mode ?? "technical").Trim().ToLowerInvariant();
        return ModeHints.ContainsKey(m) ? m : "technical";
    }

    public static string NormalizeLanguage(string? language)
    {
        var l = (language ?? "javascript").Trim().ToLowerInvariant();
        return AllowedLanguages.Contains(l) ? l : "javascript";
    }

    /// <summary>
    /// Reads the question prompt safely across both legacy/mock (`question`) and
    /// resume-grounded (`questionText`) schemas so neither side ever sees null/blank text.
    /// </summary>
    public static string GetQuestionText(JsonNode? question)
    {
        var primary = question?["question"]?.ToString()?.Trim();
        if (!string.IsNullOrEmpty(primary)) return primary;
        return question?["questionText"]?.ToString()?.Trim() ?? "";
    }

    /// <summary>
    /// Reads expected rubric points across both `expectedKeyPoints` and `evaluationCriteria`.
    /// </summary>
    public static List<string> GetKeyPoints(JsonNode? question)
    {
        var points = JsonUtil.StringList(question?["expectedKeyPoints"]);
        return points.Count > 0 ? points : JsonUtil.StringList(question?["evaluationCriteria"]);
    }

    /// <summary>
    /// Deduplicates and cryptographically shuffles a 4-option MCQ's options array using Fisher-Yates
    /// and remaps both <c>correctOptionIndex</c> and <c>correctOptionIndices</c> so LLM option
    /// duplicates and position bias (often placing the right answer at index 0) are eliminated.
    /// </summary>
    public static void ShuffleQuestionOptions(JsonObject question, Func<int, int>? nextInt = null)
    {
        if (question["options"] is not JsonArray options || options.Count < 2) return;

        var rawItems = options.Select(optionNode => optionNode?.ToString()?.Trim() ?? "").ToList();
        var correctSet = new HashSet<int>();

        if (question["correctOptionIndices"] is JsonArray multiArr && multiArr.Count > 0)
        {
            foreach (var indexNode in multiArr)
                if (indexNode is JsonValue indexVal && indexVal.TryGetValue<int>(out var idx) && idx >= 0 && idx < rawItems.Count)
                    correctSet.Add(idx);
        }
        if (correctSet.Count == 0 && question["correctOptionIndex"] is JsonValue singleVal &&
            singleVal.TryGetValue<int>(out var singleIdx) && singleIdx >= 0 && singleIdx < rawItems.Count)
        {
            correctSet.Add(singleIdx);
        }

        // Deduplicate visually identical option strings while preserving correctness flags
        var paired = new List<(string text, bool isCorrect)>();
        var seenIndexBySignature = new Dictionary<string, int>(StringComparer.Ordinal);
        for (var idx = 0; idx < rawItems.Count; idx++)
        {
            var optionText = rawItems[idx];
            if (optionText.Length == 0) continue;
            var signature = string.Join(' ',
                optionText.Replace("->", "→", StringComparison.Ordinal)
                          .Replace("=>", "→", StringComparison.Ordinal)
                          .Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
                .ToLowerInvariant();

            if (seenIndexBySignature.TryGetValue(signature, out var existingIdx))
            {
                if (correctSet.Contains(idx))
                    paired[existingIdx] = (paired[existingIdx].text, true);
                continue;
            }

            seenIndexBySignature[signature] = paired.Count;
            paired.Add((optionText, correctSet.Contains(idx)));
        }

        if (paired.Count < 2) return;

        var rng = nextInt ?? (max => RandomNumberGenerator.GetInt32(max));
        for (var index = paired.Count - 1; index > 0; index--)
        {
            var swapIndex = rng(index + 1);
            (paired[index], paired[swapIndex]) = (paired[swapIndex], paired[index]);
        }

        var shuffledOptions = new JsonArray();
        var newCorrectIndices = new List<int>();
        for (var index = 0; index < paired.Count; index++)
        {
            shuffledOptions.Add(paired[index].text);
            if (paired[index].isCorrect) newCorrectIndices.Add(index);
        }

        question["options"] = shuffledOptions;
        question["correctOptionIndices"] = new JsonArray(
            newCorrectIndices.Select(idx => (JsonNode)JsonValue.Create(idx)!).ToArray());
        question["correctOptionIndex"] = newCorrectIndices.Count > 0 ? newCorrectIndices[0] : -1;

        // If deduplication collapsed a multi-select question down to fewer than 2 correct options,
        // downgrade its questionType to "single" so UI checkboxes and grading remain consistent.
        if (string.Equals(question["questionType"]?.ToString(), "multi", StringComparison.OrdinalIgnoreCase)
            && newCorrectIndices.Count < 2)
        {
            question["questionType"] = "single";
        }
    }

    /// <summary>
    /// Validates a selected MCQ option index against the actual deduplicated option count
    /// (supporting 2–4 unique options instead of assuming a rigid 4-option array).
    /// </summary>
    public static bool IsValidOptionSelection(JsonArray? options, int selectedOptionIndex) =>
        options != null && options.Count >= 2 && selectedOptionIndex >= 0 && selectedOptionIndex < options.Count;

    public static (double score, bool isCorrect, string feedback) GradeObjectiveQuestion(
        string questionType,
        List<int> selectedIndices,
        List<int> correctIndices,
        List<string> options)
    {
        var selected = selectedIndices.Where(i => i >= 0 && i < options.Count).Distinct().OrderBy(i => i).ToList();
        var correct = correctIndices.Where(i => i >= 0 && i < options.Count).Distinct().OrderBy(i => i).ToList();

        if (selected.Count == 0)
            return (0, false, "No option was selected before time ran out.");

        if (questionType == "multi")
        {
            if (selected.SequenceEqual(correct))
                return (10, true, "All correct options selected with zero wrong picks.");

            var hits = selected.Count(i => correct.Contains(i));
            var wrong = selected.Count(i => !correct.Contains(i));
            if (hits > 0 && wrong == 0)
                return (5, false, $"Partially correct: you found {hits} of {correct.Count} right options.");

            return (0, false, "Incorrect selection — review the production trade-offs in the evaluation criteria.");
        }

        var isRight = correct.Count > 0 && selected.Count == 1 && selected[0] == correct[0];
        return isRight
            ? (10, true, "Correct — strong production-minded judgment.")
            : (0, false, "Not quite — compare your choice against the resume claim and evaluation criteria.");
    }

    public static JsonArray NormalizeQuestions(JsonArray? source, string mode, string? language = null)
    {
        var normalized = new JsonArray();
        if (source == null) return normalized;

        var normalizedMode = NormalizeMode(mode);
        for (var i = 0; i < source.Count; i++)
        {
            if (source[i] is not JsonObject raw) continue;
            var item = (JsonObject)raw.DeepClone();
            NormalizeQuestionInPlace(item, i + 1, normalizedMode, language);
            normalized.Add(item);
        }
        return normalized;
    }

    internal static void NormalizeQuestionInPlace(JsonObject question, int id, string mode, string? language = null)
    {
        var text = GetQuestionText(question);
        question["id"] = question["id"] is JsonValue idVal && idVal.TryGetValue<int>(out var existingId) && existingId > 0
            ? existingId
            : id;
        question["question"] = text;
        question["questionText"] = text;

        var diff = question["difficulty"]?.ToString()?.Trim().ToLowerInvariant();
        question["difficulty"] = diff is "easy" or "medium" or "hard" ? diff : "medium";

        var keyPoints = GetKeyPoints(question);
        question["expectedKeyPoints"] = new JsonArray(
            keyPoints.Select(p => (JsonNode)JsonValue.Create(p)!).ToArray());

        var rawCategory = question["category"]?.ToString()?.Trim() ?? "";
        var rawType = question["type"]?.ToString()?.Trim() ?? "";
        var isCoding = mode == "coding"
            || rawType.Equals("coding", StringComparison.OrdinalIgnoreCase)
            || rawCategory.Contains("coding", StringComparison.OrdinalIgnoreCase);

        if (isCoding)
        {
            question["category"] = "coding";
            question["type"] = "coding";
            question["language"] = NormalizeLanguage(question["language"]?.ToString() ?? language);
            question["starterCode"] = question["starterCode"]?.ToString() ?? "";
            question["expectedComplexity"] = question["expectedComplexity"]?.ToString() ?? "";
            question["constraints"] = new JsonArray(
                JsonUtil.StringList(question["constraints"]).Select(c => (JsonNode)JsonValue.Create(c)!).ToArray());

            var cleanCases = new JsonArray();
            if (question["testCases"] is JsonArray rawCases)
            {
                foreach (var tc in rawCases)
                {
                    if (tc is not JsonObject tcObj) continue;
                    var input = tcObj["input"]?.ToString()?.Trim() ?? "";
                    var expected = tcObj["expectedOutput"]?.ToString()?.Trim() ?? "";
                    var explanation = tcObj["explanation"]?.ToString()?.Trim() ?? "";
                    if (string.IsNullOrEmpty(input) && string.IsNullOrEmpty(expected)) continue;
                    cleanCases.Add(new JsonObject
                    {
                        ["input"] = input,
                        ["expectedOutput"] = expected,
                        ["explanation"] = explanation,
                    });
                }
            }
            question["testCases"] = cleanCases;
        }
        else
        {
            if (string.IsNullOrWhiteSpace(rawCategory))
                question["category"] = mode;
            if (string.IsNullOrWhiteSpace(rawType))
                question["type"] = mode;
        }
    }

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

    private static bool IsOwner(string? ownerUserId, string? ownerSessionId, string? userId, string? sessionId) =>
        (!string.IsNullOrWhiteSpace(userId) && ownerUserId == userId) ||
        (string.IsNullOrWhiteSpace(userId) && !string.IsNullOrWhiteSpace(sessionId) && ownerSessionId == sessionId);

    /// <summary>
    /// Generates resume-grounded assessment questions (mixed single-choice, multi-select, and written).
    /// Verifies strict resume ownership (IDOR) and falls back to persisted resume skills if the caller
    /// omitted a skill list (e.g. on-demand retry from a saved analysis report).
    /// </summary>
    public async Task<GenerateQuestionsResult> GenerateQuestions(
        List<string>? skills,
        int? count = null,
        string? difficulty = null,
        string? resumeId = null,
        string? sessionId = null,
        string? userId = null)
    {
        // ── Enforce count rules ───────────────────────────────────────────────
        var requestedCount = count ?? QuestionDefaults.BaseCount;
        if (requestedCount > QuestionDefaults.AbsoluteMax)
        {
            _logger.LogWarning("[Interview] count {Count} exceeds max {Max}, capping",
                requestedCount, QuestionDefaults.AbsoluteMax);
            requestedCount = QuestionDefaults.AbsoluteMax;
        }

        difficulty ??= "mixed";

        if (string.IsNullOrWhiteSpace(resumeId))
            throw new BadRequestException("ResumeId is required to generate resume-grounded questions");
        var resume = await _db.Resumes.AsNoTracking().FirstOrDefaultAsync(r => r.Id == resumeId);
        if (resume == null) throw new NotFoundException("Resume not found");
        if (!IsOwner(resume.UserId, resume.SessionId, userId, sessionId))
            throw new ForbiddenException();
        if (string.IsNullOrWhiteSpace(resume.RawText))
            throw new BadRequestException("Resume has no parsed text for question generation");

        var rawSkills = (skills != null && skills.Count > 0)
            ? skills
            : JsonUtil.StringList(resume.Skills);
        var cleanSkills = rawSkills
            .Select(skill => ResumeModule.ResumeService.Sanitize(skill ?? "").Trim())
            .Where(skill => skill.Length > 1)
            .Select(skill => skill.Length > 80 ? skill[..80] : skill)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(40)
            .ToList();

        if (cleanSkills.Count == 0)
            throw new BadRequestException("At least one skill is required");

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
6. Vary questionType across the set for realistic objective assessment (NO written/free-text questions):
   - ~75% of questions (e.g., 6 of 8): ""single"" (single-choice radio; exactly 4 distinct options, 1 accurate option in correctOptionIndex and correctOptionIndices: [idx]).
   - ~25% of questions (e.g., 2 of 8): ""multi"" (select-all-that-apply checkboxes; exactly 4 distinct options where exactly 2 options are accurate, listed in correctOptionIndices e.g. [1, 3], and correctOptionIndex set to the first correct index).
7. Do not put the correct option in the same index across questions.

FORMAT (RCTF)
Return only a JSON object with a questions array and skillsCovered array. Each question object must contain:
questionType (""single""|""multi""), category (string), difficulty (string), targetSkill (string), questionText (string), sourceClaim (string), evaluationCriteria (array of strings), options (array of four strings), correctOptionIndex (integer 0-3), correctOptionIndices (array of integers 0-3).
No markdown fences or conversational text.
{{
  ""questions"": [
    {{ ""questionType"": ""single"", ""category"": ""<technical or architectural category>"", ""difficulty"": ""<easy|medium|hard>"", ""targetSkill"": ""<skill evidenced by the resume>"", ""questionText"": ""<specific question>"", ""sourceClaim"": ""<exact resume excerpt>"", ""evaluationCriteria"": [""<production criterion 1>"", ""<production criterion 2>""], ""options"": [""<option 1>"", ""<option 2>"", ""<option 3>"", ""<option 4>""], ""correctOptionIndex"": 2, ""correctOptionIndices"": [2] }}
  ],
  ""skillsCovered"": [""<skill>""]
}}";

        var spec = new JsonSchemaSpec { Name = "resumeGroundedQuestions" }
            .RequireObjects("questions",
                new[] { "category", "difficulty", "targetSkill", "questionText", "sourceClaim" },
                new[] { "evaluationCriteria" },
                new[] { "correctOptionIndex" },
                new[] { "options" })
            .Require("skillsCovered", JsonSchemaSpec.JKind.Array);
        var result = await _ai.GenerateSchema(AiModels.Question, prompt, spec, temperature: 0.1);
        var questions = result?["questions"] as JsonArray ?? new JsonArray();

        // Keep the existing interview-session contract while retaining questionText,
        // supporting single/multi/text types, deduplicating options, and cryptographically shuffling MCQs.
        var validQuestions = new JsonArray();
        for (var i = 0; i < questions.Count; i++)
        {
            if (questions[i] is not JsonObject rawQuestion) continue;
            var question = (JsonObject)rawQuestion.DeepClone();
            question["question"] = question["questionText"]?.DeepClone();
            question["expectedKeyPoints"] = question["evaluationCriteria"]?.DeepClone() ?? new JsonArray();
            question["selectedOptionIndex"] = null;
            question["voiceAudioPath"] = null;

            var qType = question["questionType"]?.ToString()?.Trim().ToLowerInvariant();
            if (qType is not ("single" or "multi")) qType = "single";

            // Core Analysis Assessments are objective-only (Single-Choice Radio + Multi-Select Checkboxes)
            question["questionType"] = qType;

            if (question["options"] is not JsonArray rawOptions || rawOptions.Count < 3 ||
                rawOptions.Any(option => option is not JsonValue value || !value.TryGetValue<string>(out var text) || string.IsNullOrWhiteSpace(text)) ||
                question["correctOptionIndex"] is not JsonValue correctValue ||
                !correctValue.TryGetValue<int>(out var correctIndex) || correctIndex < 0 || correctIndex >= rawOptions.Count)
            {
                _logger.LogWarning("[Interview] skipping malformed MCQ at index {Index}", i);
                continue;
            }

            var multiIndices = new List<int>();
            if (qType == "multi" && question["correctOptionIndices"] is JsonArray rawMulti)
            {
                foreach (var node in rawMulti)
                    if (node is JsonValue v && v.TryGetValue<int>(out var idx) && idx >= 0 && idx < rawOptions.Count && !multiIndices.Contains(idx))
                        multiIndices.Add(idx);
            }

            if (qType == "multi" && multiIndices.Count >= 2 && multiIndices.Count <= 3)
            {
                question["questionType"] = "multi";
                question["correctOptionIndices"] = new JsonArray(
                    multiIndices.OrderBy(x => x).Select(x => (JsonNode)JsonValue.Create(x)!).ToArray());
                question["correctOptionIndex"] = multiIndices.Min();
            }
            else
            {
                question["questionType"] = "single";
                question["correctOptionIndices"] = new JsonArray { JsonValue.Create(correctIndex) };
            }

            // Deduplicate visually identical options and randomize order via CSPRNG
            ShuffleQuestionOptions(question);
            if (question["options"] is not JsonArray finalOptions || finalOptions.Count < 3)
            {
                _logger.LogWarning("[Interview] skipping MCQ at index {Index} with fewer than 3 unique options", i);
                continue;
            }

            question["id"] = validQuestions.Count + 1;
            validQuestions.Add(question);
        }

        if (validQuestions.Count == 0)
            throw new InvalidOperationException("AI did not generate any valid resume-grounded questions. Please try again.");

        questions = validQuestions;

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

    public async Task<object> SaveQuestionOption(string questionSetId, int questionIndex, int? selectedOptionIndex,
        string sessionId, string sessionToken, string? userId)
    {
        var set = await _db.QuestionSets.FirstOrDefaultAsync(questionSet => questionSet.Id == questionSetId);
        if (set == null) throw new NotFoundException("Question set not found");

        var resume = string.IsNullOrWhiteSpace(set.ResumeId)
            ? null
            : await _db.Resumes.AsNoTracking().FirstOrDefaultAsync(candidate => candidate.Id == set.ResumeId);
        var belongsToSession = set.SessionId == sessionToken || set.SessionId == sessionId;
        var belongsToOwner = resume != null &&
            ((!string.IsNullOrWhiteSpace(userId) && resume.UserId == userId) ||
             (string.IsNullOrWhiteSpace(userId) && (resume.SessionId == sessionToken || resume.SessionId == sessionId)));
        if (!belongsToSession && !belongsToOwner) throw new ForbiddenException("Question set does not belong to this session");

        var questions = set.Questions as JsonArray ?? new JsonArray();
        if (questionIndex < 0 || questionIndex >= questions.Count || questions[questionIndex] is not JsonObject question)
            throw new BadRequestException("Question index is outside this question set");
        var options = question["options"] as JsonArray;
        if (selectedOptionIndex is not null && !IsValidOptionSelection(options, selectedOptionIndex.Value))
            throw new BadRequestException("Selected option index must refer to one of the available options");

        question["selectedOptionIndex"] = selectedOptionIndex is null ? null : JsonValue.Create(selectedOptionIndex.Value);
        set.Questions = questions;
        await _db.SaveChangesAsync();
        return new { questionIndex, selectedOptionIndex };
    }

    // ── Mock Interview Session ────────────────────────────────────────────────

    private async Task<JsonArray> GenerateCodingQuestions(
        string? resumeId, string? jobDescription, string language, string userId, string? targetRole = null, int count = 4)
    {
        var skills = new List<string>();
        if (!string.IsNullOrEmpty(resumeId))
        {
            var resume = await _db.Resumes.AsNoTracking()
                .FirstOrDefaultAsync(r => r.Id == resumeId && r.UserId == userId);
            if (resume != null) skills = JsonUtil.StringList(resume.Skills);
        }
        else if (string.IsNullOrWhiteSpace(targetRole))
        {
            var latestResume = await _db.Resumes.AsNoTracking()
                .Where(r => r.UserId == userId)
                .OrderByDescending(r => r.CreatedAt)
                .FirstOrDefaultAsync();
            if (latestResume != null) skills = JsonUtil.StringList(latestResume.Skills);
        }

        var skillContext = !string.IsNullOrWhiteSpace(targetRole)
            ? $"Target role/topic: {targetRole.Trim()}" + (skills.Count > 0 ? $" | Candidate skills: {string.Join(", ", skills.Take(8))}" : "")
            : skills.Count > 0
                ? string.Join(", ", skills.Take(8))
                : "Data Structures, Algorithms, Arrays, Hash Maps, Trees, Async/Concurrency";
        var jdContext = !string.IsNullOrWhiteSpace(jobDescription)
            ? $"\nTarget job description context:\n{jobDescription[..Math.Min(jobDescription.Length, 1500)]}"
            : "";

        var prompt = $@"ROLE
You are a senior software engineering interviewer designing a live coding interview.

CONTEXT
Candidate background skills: {skillContext}
Target programming language: {language}{jdContext}

TASK
Generate exactly {count} realistic coding interview problems progressing in difficulty:
- 1 easy (warm-up)
- 2 medium (core algorithmic / practical engineering)
- 1 hard (optimization / edge-case heavy)

RULES
1. Every problem must have a clear, self-contained problem statement in `question`, a concise `title`, and working idiomatic `starterCode` in {language} (with function signature and brief TODO comment — never include the solution).
2. Provide 2-3 realistic `constraints` (e.g., input bounds, memory/time expectations).
3. Provide `expectedComplexity` (e.g., ""Time: O(n), Space: O(n)"").
4. Provide 2-3 concrete `testCases` with `input`, `expectedOutput`, and short `explanation`.
5. Provide 2-3 `expectedKeyPoints` describing the optimal approach and critical edge cases.
6. Use only easy, medium, or hard for `difficulty`.

FORMAT
Return ONLY a JSON object with a `questions` array (no markdown fences, no commentary):
{{
  ""questions"": [
    {{
      ""title"": ""<short problem title>"",
      ""difficulty"": ""<easy|medium|hard>"",
      ""category"": ""coding"",
      ""type"": ""coding"",
      ""question"": ""<clear problem statement with input/output format>"",
      ""starterCode"": ""<idiomatic {language} starter function stub>"",
      ""constraints"": [""<constraint 1>"", ""<constraint 2>""],
      ""expectedComplexity"": ""Time: O(...), Space: O(...)"",
      ""testCases"": [
        {{ ""input"": ""<sample input>"", ""expectedOutput"": ""<expected output>"", ""explanation"": ""<short reason>"" }}
      ],
      ""expectedKeyPoints"": [""<optimal approach>"", ""<edge case to handle>""]
    }}
  ]
}}";

        var spec = new JsonSchemaSpec { Name = "codingQuestions" }
            .RequireObjects("questions",
                new[] { "title", "difficulty", "question", "starterCode", "expectedComplexity" },
                new[] { "constraints", "expectedKeyPoints" });

        var raw = await _ai.GenerateSchema(AiModels.Question, prompt, spec, temperature: 0.2);
        var generated = raw?["questions"] as JsonArray ?? new JsonArray();
        return NormalizeQuestions(generated, "coding", language);
    }

    private async Task<JsonArray> GenerateRoleQuestions(
        string targetRole, string mode, string? jobDescription, int count = 6)
    {
        var modeHint = ModeHints.GetValueOrDefault(mode, ModeHints["technical"]);
        var jdContext = !string.IsNullOrWhiteSpace(jobDescription)
            ? $"\nAdditional job description context:\n{jobDescription[..Math.Min(jobDescription.Length, 1500)]}"
            : "";

        var prompt = $@"ROLE
You are a senior hiring manager conducting a realistic {mode} mock interview.

CONTEXT
Target role / topic: {targetRole}
Interview focus: {modeHint}{jdContext}

TASK
Generate exactly {count} high-signal {mode} interview questions progressing in difficulty (2 easy, 3 medium, 1 hard).

RULES
1. Avoid trivial textbook definitions. Probe real-world trade-offs, debugging, production incidents, architecture decisions, or concrete leadership situations.
2. Provide 2-3 specific `expectedKeyPoints` that separate a strong senior answer from a surface-level answer.
3. Provide one concise `followUp` probing question for each item.
4. Use only easy, medium, or hard for `difficulty`.

FORMAT
Return ONLY a JSON object with a `questions` array (no markdown fences, no commentary):
{{
  ""questions"": [
    {{
      ""category"": ""{mode}"",
      ""difficulty"": ""<easy|medium|hard>"",
      ""question"": ""<specific realistic interview question>"",
      ""followUp"": ""<targeted follow-up probe>"",
      ""expectedKeyPoints"": [""<key point 1>"", ""<key point 2>""]
    }}
  ]
}}";

        var spec = new JsonSchemaSpec { Name = "roleMockQuestions" }
            .RequireObjects("questions",
                new[] { "category", "difficulty", "question", "followUp" },
                new[] { "expectedKeyPoints" });

        var raw = await _ai.GenerateSchema(AiModels.Question, prompt, spec, temperature: 0.2);
        var generated = raw?["questions"] as JsonArray ?? new JsonArray();
        return NormalizeQuestions(generated, mode);
    }

    public async Task<object> StartSession(
        string? resumeId, string? jobDescription, string mode, string userId, string? questionSetId,
        string? language = null, string? targetRole = null)
    {
        var normalizedMode = NormalizeMode(mode);
        var normalizedLanguage = NormalizeLanguage(language);
        JsonArray questions = new();

        if (!string.IsNullOrEmpty(resumeId))
        {
            var ownedResume = await _db.Resumes.AsNoTracking()
                .FirstOrDefaultAsync(r => r.Id == resumeId && r.UserId == userId);
            if (ownedResume == null) throw new ForbiddenException("Resume not found or access denied");
        }

        if (normalizedMode == "coding")
        {
            // Coding Arena always generates dedicated coding problems with starterCode + testCases.
            questions = await GenerateCodingQuestions(resumeId, jobDescription, normalizedLanguage, userId, targetRole);
        }
        else if (!string.IsNullOrWhiteSpace(targetRole) && string.IsNullOrEmpty(resumeId) && string.IsNullOrEmpty(questionSetId))
        {
            // Standalone role/topic practice — no PDF resume upload required!
            questions = await GenerateRoleQuestions(targetRole.Trim(), normalizedMode, jobDescription);
        }
        else
        {
            // Try to reuse existing questions from a requested or recent QuestionSet owned by this user
            if (!string.IsNullOrEmpty(questionSetId))
            {
                var qs = await _db.QuestionSets.AsNoTracking().FirstOrDefaultAsync(q => q.Id == questionSetId);
                if (qs == null) throw new NotFoundException("Question set not found");
                if (string.IsNullOrEmpty(qs.ResumeId) ||
                    !await _db.Resumes.AnyAsync(r => r.Id == qs.ResumeId && r.UserId == userId))
                    throw new ForbiddenException();
                questions = qs.Questions as JsonArray ?? new JsonArray();
            }
            else
            {
                // If user came directly from sidebar (/interview) without a resumeId param,
                // automatically reuse their most recent analyzed resume so Start Session works immediately.
                var effectiveResumeId = resumeId;
                if (string.IsNullOrEmpty(effectiveResumeId))
                {
                    effectiveResumeId = await _db.Resumes.AsNoTracking()
                        .Where(r => r.UserId == userId)
                        .OrderByDescending(r => r.CreatedAt)
                        .Select(r => r.Id)
                        .FirstOrDefaultAsync();
                }

                if (!string.IsNullOrEmpty(effectiveResumeId))
                {
                    resumeId = effectiveResumeId;
                    var qs = await _db.QuestionSets.AsNoTracking()
                        .Where(q => q.ResumeId == effectiveResumeId)
                        .OrderByDescending(q => q.CreatedAt)
                        .FirstOrDefaultAsync();
                    questions = qs?.Questions as JsonArray ?? new JsonArray();

                    // Fallback: generate from resume skills
                    if (questions.Count == 0)
                    {
                        var resume = await _db.Resumes.AsNoTracking()
                            .FirstOrDefaultAsync(r => r.Id == effectiveResumeId && r.UserId == userId);
                        var skills = JsonUtil.StringList(resume?.Skills);
                        if (skills.Count > 0)
                        {
                            var generated = await GenerateQuestions(skills.Take(8).ToList(), resumeId: effectiveResumeId, userId: userId);
                            questions = generated.Questions;
                        }
                    }
                }
            }

            questions = NormalizeQuestions(questions, normalizedMode, normalizedLanguage);
        }

        if (questions.Count == 0)
            throw new BadRequestException("No questions available — pick a saved resume, enter a target role/topic, or try Coding Arena.");

        var session = new InterviewSession
        {
            UserId = userId,
            ResumeId = resumeId,
            Mode = normalizedMode,
            Questions = questions.DeepClone(),
            Answers = new JsonArray(),
            Status = "in_progress",
        };
        _db.InterviewSessions.Add(session);
        await _db.SaveChangesAsync();

        _logger.LogInformation("[Session] started id={Id} mode={Mode} questions={Count}",
            session.Id, normalizedMode, questions.Count);

        return new
        {
            sessionId = session.Id,
            mode = normalizedMode,
            language = normalizedMode == "coding" ? normalizedLanguage : null,
            totalQuestions = questions.Count,
            firstQuestion = questions.Count > 0 ? questions[0]?.DeepClone() : null,
            questions = questions.DeepClone(),
        };
    }

    public async Task<object> SubmitSessionAnswer(
        string sessionId, string userId, int questionIndex, string answer, bool strictMode = false)
    {
        var session = await _db.InterviewSessions.FirstOrDefaultAsync(s => s.Id == sessionId);
        if (session == null) throw new NotFoundException("Session not found");
        if (session.UserId != userId) throw new ForbiddenException();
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

        var questionText = GetQuestionText(question);
        var keyPointsList = GetKeyPoints(question);
        var keyPoints = keyPointsList.Count > 0 ? string.Join(", ", keyPointsList) : "not specified";

        var langNote = language != "en"
            ? $"\n\nIMPORTANT: Write all fields (feedback, improvements, improvedAnswer, followUpQuestion) in {LangNames.GetValueOrDefault(language, language)} only."
            : "";

        var persona = strictMode
            ? "You are a strict staff-level technical interviewer at a top product company. Do NOT accept vague buzzwords or hand-waving — penalize missing specifics, edge cases, or trade-offs, and probe the exact gap."
            : "You are a senior technical interview coach evaluating a candidate's performance constructively.";

        var followUpRule = strictMode
            ? "If score < 8, write ONE sharp, realistic followUpQuestion probing the single biggest gap or unverified claim in the candidate's answer (otherwise empty string \"\")."
            : "If score < 7, write ONE helpful followUpQuestion probing the main gap in the candidate's answer (otherwise empty string \"\").";

        var prompt = $@"{persona}

## Context
Interview mode: {session.Mode} — {ModeHints.GetValueOrDefault(session.Mode, "assess accuracy and clarity")}
Question: {questionText}
Expected key points: {keyPoints}

Candidate's answer:
""{answer}""

## Task
1. Score this answer honestly (0-10).
2. Classify expected/relevant points into `coveredKeyPoints` (what the candidate genuinely demonstrated) and `missedKeyPoints` (what they omitted or got wrong).
3. {followUpRule}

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
  ""feedback"": ""<2–3 sentences: concise, direct assessment identifying strengths and the most important gap>"",
  ""coveredKeyPoints"": [""<key concept clearly covered>""],
  ""missedKeyPoints"": [""<important gap or missed edge case>""],
  ""improvements"": [""<specific actionable improvement 1>"", ""<specific actionable improvement 2>""],
  ""improvedAnswer"": ""<model answer covering all expected key points in 2–4 sentences>"",
  ""followUpQuestion"": ""<one targeted follow-up probe when score is below threshold, else empty string>""
}}{langNote}";

        var evaluation = await _ai.Generate(AiModels.Question, prompt);
        var score = Math.Clamp(JsonUtil.Num(evaluation, "score"), 0, 10);
        var covered = JsonUtil.StringList(evaluation?["coveredKeyPoints"]);
        var missed = JsonUtil.StringList(evaluation?["missedKeyPoints"]);
        var rawFollowUp = evaluation?["followUpQuestion"]?.ToString()?.Trim() ?? "";
        var followUpThreshold = strictMode ? 8 : 7;
        var followUpQuestion = score < followUpThreshold && !string.IsNullOrWhiteSpace(rawFollowUp)
            ? rawFollowUp
            : "";

        // Update answers array
        var answers = session.Answers as JsonArray ?? new JsonArray();
        var answerRecord = new JsonObject
        {
            ["questionIndex"] = questionIndex,
            ["questionId"] = question["id"]?.DeepClone(),
            ["question"] = questionText,
            ["answer"] = answer,
            ["score"] = score,
            ["feedback"] = evaluation?["feedback"]?.ToString() ?? "",
            ["coveredKeyPoints"] = new JsonArray(covered.Select(c => (JsonNode)JsonValue.Create(c)!).ToArray()),
            ["missedKeyPoints"] = new JsonArray(missed.Select(m => (JsonNode)JsonValue.Create(m)!).ToArray()),
            ["improvements"] = evaluation?["improvements"]?.DeepClone() ?? new JsonArray(),
            ["improvedAnswer"] = evaluation?["improvedAnswer"]?.ToString() ?? "",
            ["followUpQuestion"] = followUpQuestion,
            ["strictMode"] = strictMode,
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

        // Honest scoring: average across ALL questions in the session (unanswered/skipped count as 0)
        // while still tracking answered count separately.
        var scored = newAnswers.Where(a => a?["skipped"]?.GetValue<bool>() != true).ToList();
        var completedCount = scored.Count;
        var denominator = Math.Max(questions.Count, completedCount);
        var honestAvg = denominator > 0 ? scored.Sum(a => JsonUtil.Num(a, "score")) / denominator : 0;

        session.Answers = newAnswers;
        session.CompletedCount = completedCount;
        session.AvgScore = Math.Round(honestAvg * 10) / 10;
        await _db.SaveChangesAsync();

        // Adaptive next question (Phase 13.5): difficulty steps with the score.
        var served = ServedIndices(newAnswers);
        var (nextIdx, direction) = PickAdaptiveNext(questions, served, DiffLevel(question), score, neutral: false);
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

    public async Task<object> EvaluateFollowUp(
        string sessionId, string userId, int questionIndex, string followUpQuestion, string answer)
    {
        var session = await _db.InterviewSessions.AsNoTracking().FirstOrDefaultAsync(s => s.Id == sessionId);
        if (session == null) throw new NotFoundException("Session not found");
        if (session.UserId != userId) throw new ForbiddenException();

        var prompt = $@"You are a strict senior technical interviewer evaluating a candidate's response to your follow-up probe.

Follow-up question asked: {followUpQuestion}
Candidate's follow-up response:
""{answer[..Math.Min(answer.Length, 4000)]}""

Return ONLY valid JSON (no markdown fences):
{{
  ""score"": <integer 0-10>,
  ""feedback"": ""<2 direct sentences on whether they closed the gap>"",
  ""improvedAnswer"": ""<concise 2-3 sentence ideal response>""
}}";

        var eval = await _ai.Generate(AiModels.Question, prompt);
        return new
        {
            score = Math.Clamp(JsonUtil.Num(eval, "score"), 0, 10),
            feedback = eval?["feedback"]?.ToString() ?? "Follow-up evaluated.",
            improvedAnswer = eval?["improvedAnswer"]?.ToString() ?? "",
        };
    }

    /// <summary>Skip the current question (no evaluation) and adaptively serve the next one.</summary>
    public async Task<object> SkipSessionQuestion(string sessionId, string userId, int questionIndex)
    {
        var session = await _db.InterviewSessions.FirstOrDefaultAsync(s => s.Id == sessionId);
        if (session == null) throw new NotFoundException("Session not found");
        if (session.UserId != userId) throw new ForbiddenException();
        if (session.Status == "completed") throw new BadRequestException("Session already completed");

        var questions = session.Questions as JsonArray ?? new JsonArray();
        if (questionIndex < 0 || questionIndex >= questions.Count)
            throw new BadRequestException($"No question at index {questionIndex}");
        var question = questions[questionIndex]!;

        // Record a skip marker so the question is treated as "served" but never scored.
        var skipRecord = new JsonObject
        {
            ["questionIndex"] = questionIndex,
            ["question"] = GetQuestionText(question),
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

    public async Task<object> EndSession(string sessionId, string userId)
    {
        var session = await _db.InterviewSessions.FirstOrDefaultAsync(s => s.Id == sessionId);
        if (session == null) throw new NotFoundException("Session not found");
        if (session.UserId != userId) throw new ForbiddenException();

        var totalQuestions = (session.Questions as JsonArray)?.Count ?? 0;
        var answers = session.Answers as JsonArray ?? new JsonArray();
        var scored = answers.Where(a => a?["skipped"]?.GetValue<bool>() != true).ToList();
        var skippedCount = answers.Count(a => a?["skipped"]?.GetValue<bool>() == true);
        var denominator = Math.Max(totalQuestions, scored.Count);
        var honestAvg = denominator > 0
            ? scored.Sum(a => JsonUtil.Num(a, "score")) / denominator
            : 0;
        var roundedAvg = Math.Round(honestAvg * 10) / 10;

        session.Status = "completed";
        session.EndedAt = DateTime.UtcNow;
        session.CompletedCount = scored.Count;
        session.AvgScore = roundedAvg;
        await _db.SaveChangesAsync();

        return new
        {
            sessionId,
            avgScore = roundedAvg,
            overallPercentage = (int)Math.Round(roundedAvg * 10),
            answeredCount = scored.Count,
            skippedCount,
            completedCount = session.CompletedCount,
            totalQuestions,
            answers = answers.DeepClone(),
            status = "completed",
        };
    }

    public async Task<InterviewSession> GetSession(string sessionId, string userId)
    {
        var session = await _db.InterviewSessions.AsNoTracking().FirstOrDefaultAsync(s => s.Id == sessionId);
        if (session == null) throw new NotFoundException("Session not found");
        if (session.UserId != userId) throw new ForbiddenException();
        session.Questions = NormalizeQuestions(session.Questions as JsonArray, session.Mode);
        return session;
    }

    public async Task DeleteSession(string sessionId, string userId)
    {
        var session = await _db.InterviewSessions.FirstOrDefaultAsync(s => s.Id == sessionId);
        if (session == null) throw new NotFoundException("Session not found");
        if (session.UserId != userId) throw new ForbiddenException();

        _db.InterviewSessions.Remove(session);
        await _db.SaveChangesAsync();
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

    // ── Proctored Batch Assessment Submission & History ───────────────────────

    public async Task<object> SubmitAssessment(string userId, SubmitAssessmentDto dto)
    {
        if (!string.IsNullOrWhiteSpace(dto.ResumeId))
        {
            var ownsResume = await _db.Resumes.AsNoTracking()
                .AnyAsync(r => r.Id == dto.ResumeId && r.UserId == userId);
            if (!ownsResume) throw new ForbiddenException("Resume not found or access denied");
        }

        var effectiveResumeId = dto.ResumeId;
        string? verifiedChatSessionId = null;
        if (!string.IsNullOrWhiteSpace(dto.ChatSessionId))
        {
            var trimmedChatId = dto.ChatSessionId.Trim();
            var chat = await _db.ChatSessions.AsNoTracking()
                .Where(c => c.Id == trimmedChatId && c.UserId == userId)
                .Select(c => new { c.Id, c.ResumeId })
                .FirstOrDefaultAsync();
            if (chat == null) throw new ForbiddenException("Analysis session not found or access denied");
            verifiedChatSessionId = chat.Id;
            effectiveResumeId ??= chat.ResumeId;
        }

        JsonArray sourceQuestions = new();

        if (!string.IsNullOrWhiteSpace(dto.QuestionSetId))
        {
            var qs = await _db.QuestionSets.AsNoTracking().FirstOrDefaultAsync(q => q.Id == dto.QuestionSetId);
            if (qs == null) throw new NotFoundException("Question set not found");
            if (string.IsNullOrEmpty(qs.ResumeId) ||
                !await _db.Resumes.AsNoTracking().AnyAsync(r => r.Id == qs.ResumeId && r.UserId == userId))
                throw new ForbiddenException();
            sourceQuestions = qs.Questions as JsonArray ?? new JsonArray();
            effectiveResumeId ??= qs.ResumeId;
        }
        else if (dto.Questions is JsonArray clientQuestions && clientQuestions.Count > 0)
        {
            sourceQuestions = clientQuestions;
        }

        if (sourceQuestions.Count == 0)
            throw new BadRequestException("No assessment questions provided");
        if (sourceQuestions.Count > QuestionDefaults.AbsoluteMax)
            throw new BadRequestException($"Assessment cannot exceed {QuestionDefaults.AbsoluteMax} questions.");

        var answerLookup = (dto.Answers ?? new List<AssessmentAnswerInputDto>())
            .GroupBy(a => a.QuestionIndex)
            .ToDictionary(g => g.Key, g => g.Last());

        var evalTasks = new List<Task<(int idx, JsonObject record)>>();

        for (var i = 0; i < sourceQuestions.Count; i++)
        {
            if (sourceQuestions[i] is not JsonObject q) continue;
            var index = i;
            var qCopy = (JsonObject)q.DeepClone();
            answerLookup.TryGetValue(index, out var input);

            evalTasks.Add(Task.Run(async () =>
            {
                var qText = GetQuestionText(qCopy);
                var qType = qCopy["questionType"]?.ToString()?.Trim().ToLowerInvariant();
                var options = JsonUtil.StringList(qCopy["options"]);
                if (qType is not ("single" or "multi" or "text"))
                    qType = options.Count > 0 ? "single" : "text";

                var criteria = GetKeyPoints(qCopy);
                var sourceClaim = qCopy["sourceClaim"]?.ToString() ?? "";
                var targetSkill = qCopy["targetSkill"]?.ToString() ?? qCopy["category"]?.ToString() ?? "";
                var difficulty = qCopy["difficulty"]?.ToString() ?? "medium";

                var correctIndices = new List<int>();
                if (qCopy["correctOptionIndices"] is JsonArray cArr)
                {
                    foreach (var n in cArr)
                        if (n is JsonValue v && v.TryGetValue<int>(out var ci) && ci >= 0 && ci < options.Count && !correctIndices.Contains(ci))
                            correctIndices.Add(ci);
                }
                if (correctIndices.Count == 0 && qCopy["correctOptionIndex"] is JsonValue sv &&
                    sv.TryGetValue<int>(out var singleC) && singleC >= 0 && singleC < options.Count)
                {
                    correctIndices.Add(singleC);
                }

                double score;
                bool isCorrect;
                string feedback;
                var improvements = new JsonArray();
                string improvedAnswer = "";
                var selectedIndices = input?.SelectedOptionIndices ?? new List<int>();
                var textAnswer = input?.TextAnswer?.Trim() ?? "";

                if (qType == "text")
                {
                    if (string.IsNullOrWhiteSpace(textAnswer))
                    {
                        score = 0;
                        isCorrect = false;
                        feedback = "No written response submitted before the timer ended.";
                        improvedAnswer = criteria.Count > 0
                            ? "Strong answers address: " + string.Join("; ", criteria)
                            : "";
                    }
                    else
                    {
                        var keyPointsText = criteria.Count > 0 ? string.Join(", ", criteria) : "clarity, depth, production trade-offs";
                        var evalPrompt = $@"You are a senior technical interviewer grading a candidate's short written answer.

Question: {qText}
Resume claim probed: {sourceClaim}
Evaluation criteria: {keyPointsText}

Candidate answer:
""{textAnswer[..Math.Min(textAnswer.Length, 4000)]}""

Return ONLY valid JSON (no markdown fences):
{{
  ""score"": <integer 0-10>,
  ""feedback"": ""<2 concise sentences: what was strong and the main gap>"",
  ""improvements"": [""<actionable improvement 1>"", ""<actionable improvement 2>""],
  ""improvedAnswer"": ""<concise 2-3 sentence model answer covering the criteria>""
}}";
                        try
                        {
                            var eval = await _ai.Generate(AiModels.Question, evalPrompt);
                            score = Math.Clamp(JsonUtil.Num(eval, "score"), 0, 10);
                            isCorrect = score >= 7;
                            feedback = eval?["feedback"]?.ToString() ?? "Response evaluated.";
                            improvements = eval?["improvements"]?.DeepClone() as JsonArray ?? new JsonArray();
                            improvedAnswer = eval?["improvedAnswer"]?.ToString() ?? "";
                        }
                        catch (Exception ex)
                        {
                            _logger.LogWarning("[Assessment] text evaluation fallback for Q{Idx}: {Msg}", index + 1, ex.Message);
                            score = 5;
                            isCorrect = false;
                            feedback = "Your response was recorded. Compare it against the evaluation criteria below.";
                            improvedAnswer = criteria.Count > 0 ? "Key criteria: " + string.Join("; ", criteria) : "";
                        }
                    }
                }
                else
                {
                    (score, isCorrect, feedback) = GradeObjectiveQuestion(qType, selectedIndices, correctIndices, options);
                    improvedAnswer = correctIndices.Count > 0
                        ? string.Join(" | ", correctIndices.Select(ci => options[ci]))
                        : "";
                }

                var userAnswerDisplay = qType == "text"
                    ? textAnswer
                    : string.Join(" | ", selectedIndices.Where(si => si >= 0 && si < options.Count).Distinct().Select(si => options[si]));

                var rec = new JsonObject
                {
                    ["questionIndex"] = index,
                    ["questionType"] = qType,
                    ["question"] = qText,
                    ["targetSkill"] = targetSkill,
                    ["difficulty"] = difficulty,
                    ["sourceClaim"] = sourceClaim,
                    ["evaluationCriteria"] = new JsonArray(criteria.Select(c => (JsonNode)JsonValue.Create(c)!).ToArray()),
                    ["options"] = new JsonArray(options.Select(o => (JsonNode)JsonValue.Create(o)!).ToArray()),
                    ["selectedOptionIndices"] = new JsonArray(selectedIndices.Distinct().Select(si => (JsonNode)JsonValue.Create(si)!).ToArray()),
                    ["correctOptionIndices"] = new JsonArray(correctIndices.Select(ci => (JsonNode)JsonValue.Create(ci)!).ToArray()),
                    ["answer"] = userAnswerDisplay,
                    ["textAnswer"] = textAnswer,
                    ["isCorrect"] = isCorrect,
                    ["score"] = score,
                    ["feedback"] = feedback,
                    ["improvements"] = improvements,
                    ["improvedAnswer"] = improvedAnswer,
                    ["tabSwitches"] = index == 0 ? Math.Max(0, dto.TabSwitches) : 0,
                    ["chatSessionId"] = index == 0 ? verifiedChatSessionId : null,
                };
                return (index, rec);
            }));
        }

        var evaluated = (await Task.WhenAll(evalTasks)).OrderBy(x => x.idx).ToList();
        var answersArray = new JsonArray();
        foreach (var (_, rec) in evaluated) answersArray.Add(rec);

        var totalCount = evaluated.Count;
        var correctCount = evaluated.Count(x => x.record["isCorrect"]?.GetValue<bool>() == true);
        var avgScore = totalCount > 0
            ? Math.Round(evaluated.Average(x => JsonUtil.Num(x.record, "score")) * 10) / 10
            : 0;
        var endedAt = DateTime.UtcNow;
        var durationSeconds = Math.Clamp(dto.DurationSeconds, 0, 14400);

        var session = new InterviewSession
        {
            UserId = userId,
            ResumeId = effectiveResumeId,
            Mode = "assessment",
            Questions = sourceQuestions.DeepClone(),
            Answers = answersArray.DeepClone(),
            AvgScore = avgScore,
            CompletedCount = totalCount,
            Status = "completed",
            StartedAt = endedAt.AddSeconds(-durationSeconds),
            EndedAt = endedAt,
        };
        _db.InterviewSessions.Add(session);
        await _db.SaveChangesAsync();

        // Keep database history bounded (rolling latest 10 attempts per resume/session while preserving the highest-scoring attempt)
        await PruneOldAssessmentAttemptsAsync(userId, effectiveResumeId, verifiedChatSessionId);

        _logger.LogInformation("[Assessment] saved attempt id={Id} userId={UserId} avgScore={Score} tabSwitches={Tabs}",
            session.Id, userId, avgScore, dto.TabSwitches);

        return new
        {
            id = session.Id,
            resumeId = session.ResumeId,
            chatSessionId = verifiedChatSessionId,
            avgScore,
            percentage = (int)Math.Round(avgScore * 10),
            correctCount,
            totalQuestions = totalCount,
            durationSeconds,
            tabSwitches = Math.Max(0, dto.TabSwitches),
            completedAt = endedAt,
            answers = answersArray,
        };
    }

    public const int MaxRetainedAssessmentAttempts = 10;

    /// <summary>
    /// Computes which older attempt IDs should be pruned when exceeding <paramref name="maxRetained"/>,
    /// always keeping the latest (maxRetained - 1) attempts PLUS the highest-scoring attempt.
    /// Expects <paramref name="orderedNewestFirst"/> sorted by CreatedAt descending.
    /// </summary>
    public static List<string> SelectAssessmentIdsToPrune(
        IReadOnlyList<(string Id, double AvgScore, DateTime CreatedAt)> orderedNewestFirst,
        int maxRetained = MaxRetainedAssessmentAttempts)
    {
        if (orderedNewestFirst.Count <= maxRetained) return new List<string>();

        var keepIds = orderedNewestFirst
            .Take(Math.Max(0, maxRetained - 1))
            .Select(item => item.Id)
            .ToHashSet(StringComparer.Ordinal);

        var best = orderedNewestFirst
            .OrderByDescending(item => item.AvgScore)
            .ThenByDescending(item => item.CreatedAt)
            .FirstOrDefault();
        if (!string.IsNullOrEmpty(best.Id))
            keepIds.Add(best.Id);

        if (keepIds.Count < maxRetained)
        {
            foreach (var extra in orderedNewestFirst.Where(item => !keepIds.Contains(item.Id)).Take(maxRetained - keepIds.Count))
                keepIds.Add(extra.Id);
        }

        return orderedNewestFirst
            .Where(item => !keepIds.Contains(item.Id))
            .Select(item => item.Id)
            .ToList();
    }

    private async Task PruneOldAssessmentAttemptsAsync(string userId, string? resumeId, string? chatSessionId)
    {
        var query = _db.InterviewSessions.AsNoTracking()
            .Where(s => s.UserId == userId && s.Mode == "assessment" && s.Status == "completed");

        if (!string.IsNullOrWhiteSpace(resumeId))
        {
            query = query.Where(s => s.ResumeId == resumeId);
        }
        else if (!string.IsNullOrWhiteSpace(chatSessionId))
        {
            query = query.Where(s => s.ResumeId == null);
        }
        else
        {
            return;
        }

        List<(string Id, double AvgScore, DateTime CreatedAt)> candidates;
        if (!string.IsNullOrWhiteSpace(resumeId))
        {
            var rows = await query
                .OrderByDescending(s => s.CreatedAt)
                .Select(s => new { s.Id, s.AvgScore, s.CreatedAt })
                .ToListAsync();
            candidates = rows.Select(r => (r.Id, r.AvgScore, r.CreatedAt)).ToList();
        }
        else
        {
            var trimmedChatId = chatSessionId!.Trim();
            var rows = await query
                .OrderByDescending(s => s.CreatedAt)
                .Select(s => new { s.Id, s.AvgScore, s.CreatedAt, s.Answers })
                .Take(100)
                .ToListAsync();
            candidates = rows
                .Where(s => s.Answers is JsonArray arr && arr.Count > 0 &&
                            string.Equals(arr[0]?["chatSessionId"]?.ToString(), trimmedChatId, StringComparison.Ordinal))
                .Select(r => (r.Id, r.AvgScore, r.CreatedAt))
                .ToList();
        }

        var idsToRemove = SelectAssessmentIdsToPrune(candidates, MaxRetainedAssessmentAttempts);
        if (idsToRemove.Count == 0) return;

        await _db.InterviewSessions
            .Where(s => s.UserId == userId && idsToRemove.Contains(s.Id))
            .ExecuteDeleteAsync();
    }

    public async Task<object> GetAssessments(string userId, string? resumeId = null, string? chatSessionId = null)
    {
        var query = _db.InterviewSessions.AsNoTracking()
            .Where(s => s.UserId == userId && s.Mode == "assessment" && s.Status == "completed");

        List<InterviewSession> rows;
        if (!string.IsNullOrWhiteSpace(resumeId))
        {
            rows = await query
                .Where(s => s.ResumeId == resumeId)
                .OrderByDescending(s => s.CreatedAt)
                .Take(20)
                .ToListAsync();
        }
        else if (!string.IsNullOrWhiteSpace(chatSessionId))
        {
            var trimmedSessionId = chatSessionId.Trim();
            var legacyRows = await query
                .Where(s => s.ResumeId == null)
                .OrderByDescending(s => s.CreatedAt)
                .Take(100)
                .ToListAsync();
            rows = legacyRows
                .Where(s => s.Answers is JsonArray arr && arr.Count > 0 &&
                            string.Equals(arr[0]?["chatSessionId"]?.ToString(), trimmedSessionId, StringComparison.Ordinal))
                .Take(20)
                .ToList();
        }
        else
        {
            rows = await query
                .OrderByDescending(s => s.CreatedAt)
                .Take(20)
                .ToListAsync();
        }

        return rows.Select(s =>
        {
            var ans = s.Answers as JsonArray ?? new JsonArray();
            var correctCount = ans.Count(a => a?["isCorrect"]?.GetValue<bool>() == true);
            var tabSwitches = ans.Count > 0 ? (int)JsonUtil.Num(ans[0], "tabSwitches") : 0;
            var durationSeconds = s.EndedAt.HasValue
                ? Math.Max(0, (int)Math.Round((s.EndedAt.Value - s.StartedAt).TotalSeconds))
                : 0;

            return new
            {
                id = s.Id,
                resumeId = s.ResumeId,
                avgScore = s.AvgScore,
                percentage = (int)Math.Round(s.AvgScore * 10),
                correctCount,
                totalQuestions = s.CompletedCount,
                durationSeconds,
                tabSwitches,
                completedAt = s.EndedAt ?? s.CreatedAt,
                answers = ans.DeepClone(),
            };
        }).ToList();
    }
}
