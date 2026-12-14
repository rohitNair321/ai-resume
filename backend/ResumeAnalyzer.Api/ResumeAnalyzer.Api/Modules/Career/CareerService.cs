using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Core;
using ResumeAnalyzer.Api.Data;
using ResumeAnalyzer.Api.Integrations;
using ResumeAnalyzer.Api.Modules.Gap;
using ResumeAnalyzer.Api.Modules.Interview;
using ResumeAnalyzer.Api.Modules.Job;
using ResumeAnalyzer.Api.Modules.ResumeModule;

namespace ResumeAnalyzer.Api.Modules.Career;

/// <summary>Port of backend/src/modules/career/career.service.ts — SSE pipeline orchestrator.</summary>
public class CareerService
{
    private static readonly Dictionary<string, string> LangNames = new()
    {
        ["hi"] = "Hindi", ["ta"] = "Tamil", ["te"] = "Telugu", ["kn"] = "Kannada", ["mr"] = "Marathi",
    };

    // Domain → skill keyword sets for detection
    private static readonly Dictionary<string, string[]> DomainSkills = new()
    {
        ["frontend"] = new[] { "react", "angular", "vue", "svelte", "html", "css", "tailwind", "typescript", "javascript", "next.js", "nuxt" },
        ["backend"] = new[] { "node", "nestjs", "express", "django", "fastapi", "spring", "rails", "laravel", "go", "rust", "java", "c#", ".net" },
        ["fullstack"] = new[] { "react", "angular", "node", "nestjs", "postgresql", "mysql", "mongodb", "rest api", "graphql" },
        ["data-science"] = new[] { "python", "pandas", "numpy", "scikit-learn", "tensorflow", "pytorch", "sql", "machine learning", "deep learning", "nlp" },
        ["devops"] = new[] { "docker", "kubernetes", "aws", "gcp", "azure", "terraform", "ci/cd", "jenkins", "github actions", "ansible" },
        ["mobile"] = new[] { "react native", "flutter", "swift", "kotlin", "android", "ios", "expo" },
    };

    private readonly ResumeService _resumeService;
    private readonly InterviewService _interviewService;
    private readonly JobService _jobService;
    private readonly GapService _gapService;
    private readonly AiService _ai;
    private readonly Core.Rag.RagService _rag;
    private readonly AppDbContext _db;
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<CareerService> _logger;

    public CareerService(
        ResumeService resumeService,
        InterviewService interviewService,
        JobService jobService,
        GapService gapService,
        AiService ai,
        Core.Rag.RagService rag,
        AppDbContext db,
        IServiceScopeFactory scopeFactory,
        ILogger<CareerService> logger)
    {
        _resumeService = resumeService;
        _interviewService = interviewService;
        _jobService = jobService;
        _gapService = gapService;
        _ai = ai;
        _rag = rag;
        _db = db;
        _scopeFactory = scopeFactory;
        _logger = logger;
    }

    // ── Non-streaming pipeline (kept for backward compat) ─────────────────────

    public async Task<object> FullPipeline(IFormFile file, string jobDescription, string? userId, string? sessionId)
    {
        var resume = await _resumeService.ExtractResume(file, userId, sessionId);
        var skills = CleanSkills(resume.Skills);

        if (skills.Count == 0)
        {
            return new
            {
                statusCode = 400,
                message = "Resume parsing failed — no skills found",
                data = new { resume = (object?)null, jobMatch = (object?)null, questions = (object?)null },
            };
        }

        var jobMatch = await _jobService.MatchJob(skills, jobDescription, resume.Id);
        var questions = await _interviewService.GenerateQuestions(skills, resumeId: resume.Id, sessionId: sessionId, userId: userId);
        await SavePipelineSession(resume.Id, jobDescription, jobMatch, questions, userId: userId, sessionId: sessionId);

        return new
        {
            statusCode = 200,
            message = "Full pipeline executed successfully",
            data = new { resume = resume.ToResponse(), jobMatch = jobMatch.ToData(), questions = questions.ToResponse() },
        };
    }

    // ── Streaming pipeline ─────────────────────────────────────────────────────
    //
    // Sends an SSE event pair (started → completed) per step:
    //   event: pipeline  data: { type, status, data? }
    //   event: done      data: { success }
    //   event: error     data: { message, step }

    public async Task FullPipelineStream(IFormFile file, string jobDescription, HttpResponse res, string? userId, string? sessionId)
    {
        _logger.LogInformation("[Pipeline] stream called, file={File}, jd={Jd}",
            file?.FileName, jobDescription?.Substring(0, Math.Min(jobDescription?.Length ?? 0, 30)));
        await _ai.SetupSse(res);

        var currentStep = "resume";

        try
        {
            // ── STEP 1: Parse resume ─────────────────────────────────────────
            currentStep = "resume";
            await SendPipelineEvent(res, new { type = "resume", status = "started" });

            var resume = await _resumeService.ExtractResume(file!, userId, sessionId);
            var skills = CleanSkills(resume.Skills);

            if (skills.Count == 0)
            {
                await SendPipelineEvent(res, new
                {
                    type = "resume",
                    status = "failed",
                    message = "No skills found in resume — check the file and try again",
                });
                await _ai.SseEvent(res, "done", new { success = false });
                return;
            }

            await SendPipelineEvent(res, new
            {
                type = "resume",
                status = "completed",
                data = new
                {
                    id = resume.Id,
                    name = resume.Name,
                    skills,
                    skillCount = skills.Count,
                    experience = resume.Experience,
                },
            });

            // ── STEP 2: Job match ─────────────────────────────────────────────
            currentStep = "jobMatch";
            await SendPipelineEvent(res, new { type = "jobMatch", status = "started" });

            JobMatchResult jobMatch;
            try
            {
                jobMatch = await _jobService.MatchJob(skills, jobDescription ?? "", resume.Id);
            }
            catch (Exception err)
            {
                _logger.LogError("[Pipeline] job match failed: {Msg}", err.Message);
                jobMatch = new JobMatchResult
                {
                    MatchScore = 0,
                    MatchedSkills = new JsonArray(),
                    MissingSkills = new JsonArray(skills.Select(s => (JsonNode)JsonValue.Create(s)!).ToArray()),
                    Summary = "Job match evaluation failed. Please try again.",
                };
            }

            await SendPipelineEvent(res, new { type = "jobMatch", status = "completed", data = jobMatch.ToData() });

            // ── STEP 3: Generate interview questions ─────────────────────────
            currentStep = "questions";
            await SendPipelineEvent(res, new { type = "questions", status = "started" });

            InterviewService.GenerateQuestionsResult questions;
            try
            {
                questions = await _interviewService.GenerateQuestions(skills, resumeId: resume.Id, sessionId: sessionId, userId: userId);
            }
            catch (Exception err)
            {
                _logger.LogError("[Pipeline] question generation failed: {Msg}", err.Message);
                questions = new InterviewService.GenerateQuestionsResult
                {
                    Questions = new JsonArray(),
                    TotalCount = 0,
                    SkillsCovered = new JsonArray(skills.Select(s => (JsonNode)JsonValue.Create(s)!).ToArray()),
                };
            }

            // NestJS sent the whole { statusCode, message, data } wrapper as the event payload
            await SendPipelineEvent(res, new { type = "questions", status = "completed", data = questions.ToResponse() });

            // ── STEP 4: Gap analysis (non-fatal) ──────────────────────────────
            currentStep = "gap";
            await SendPipelineEvent(res, new { type = "gap", status = "started" });

            GapAnalysisResult? gapResult = null;
            try
            {
                gapResult = await _gapService.AnalyzeGaps(
                    resume.Id,
                    userId,
                    null,   // chatSessionId — linked after session created
                    JsonUtil.StringList(jobMatch.MatchedSkills),
                    JsonUtil.StringList(jobMatch.MissingSkills),
                    jobDescription ?? "");

                await SendPipelineEvent(res, new { type = "gap", status = "completed", data = gapResult });
            }
            catch (Exception err)
            {
                _logger.LogWarning("[Pipeline] gap analysis failed (non-fatal): {Msg}", err.Message);
                await SendPipelineEvent(res, new { type = "gap", status = "failed", message = "Gap analysis skipped" });
            }

            // ── STEP 5: Persist session (fire-and-forget) ─────────────────────
            var resumeId = resume.Id;
            var jd = jobDescription ?? "";
            var matchScore = jobMatch.MatchScore;
            var questionCount = questions.TotalCount;
            var gapId = gapResult?.Id;
            _ = Task.Run(async () =>
            {
                try
                {
                    using var scope = _scopeFactory.CreateScope();
                    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                    await SavePipelineSessionScoped(db, resumeId, jd, matchScore, questionCount, gapId, userId, sessionId);
                }
                catch (Exception err)
                {
                    _logger.LogError("[Pipeline] session save failed: {Msg}", err.Message);
                }
            });

            // ── Done ──────────────────────────────────────────────────────────
            await _ai.SseEvent(res, "done", new { success = true });
        }
        catch (Exception err)
        {
            _logger.LogError(err, "[Pipeline] error at step={Step}: {Msg}", currentStep, err.Message);
            try
            {
                await _ai.SseEvent(res, "error", new
                {
                    message = err.Message ?? "Pipeline failed",
                    step = currentStep,
                });
            }
            catch { /* client disconnected */ }
        }
        finally
        {
            try { await res.CompleteAsync(); } catch { }
        }
    }

    // ── Private helpers ─────────────────────────────────────────────────────────

    private Task SendPipelineEvent(HttpResponse res, object payload) => _ai.SseEvent(res, "pipeline", payload);

    private static List<string> CleanSkills(List<string>? raw)
        => (raw ?? new List<string>()).Where(s => !string.IsNullOrWhiteSpace(s) && s.Trim().Length > 1).ToList();

    private async Task SavePipelineSession(
        string resumeId, string jobDescription, JobMatchResult jobMatch,
        InterviewService.GenerateQuestionsResult questions, string? gapAnalysisId = null,
        string? userId = null, string? sessionId = null)
    {
        await SavePipelineSessionScoped(_db, resumeId, jobDescription, jobMatch.MatchScore, questions.TotalCount, gapAnalysisId, userId, sessionId);
    }

    private static async Task SavePipelineSessionScoped(
        AppDbContext db, string resumeId, string jobDescription,
        double matchScore, int questionCount, string? gapAnalysisId,
        string? userId = null, string? sessionId = null)
    {
        var session = new PipelineSession
        {
            UserId = userId,
            SessionId = sessionId,
            ResumeId = resumeId,
            JobDescription = jobDescription.Substring(0, Math.Min(jobDescription.Length, 5000)),
            MatchScore = matchScore,
            QuestionCount = questionCount,
            Status = "completed",
        };
        db.PipelineSessions.Add(session);
        await db.SaveChangesAsync();

        // Back-link gap analysis to chat session (best-effort)
        if (gapAnalysisId != null)
        {
            try
            {
                await db.ChatSessions
                    .Where(c => c.ResumeId == resumeId && c.GapAnalysisId == null)
                    .ExecuteUpdateAsync(s => s.SetProperty(c => c.GapAnalysisId, gapAnalysisId));
            }
            catch { }
        }
    }

    // ── Prep Roadmap ────────────────────────────────────────────────────────────

    public async Task<object> GeneratePrepRoadmap(
        string? resumeId, string? userId, List<string> matchedSkills, List<string> missingSkills)
    {
        var domain = DetectDomain(matchedSkills, missingSkills);
        var week1 = BuildWeek1(missingSkills, matchedSkills);

        JsonArray week2 = new(), week3 = new(), week4 = new();

        try
        {
            var aiPrompt = $@"You are a career coach creating a personalised study roadmap.

Domain: {domain}
Skills the candidate has: {string.Join(", ", matchedSkills.Take(8))}
Skills to learn: {string.Join(", ", missingSkills.Take(8))}

Return ONLY valid JSON with this exact shape:
{{
  ""week2"": [{{ ""day"": 1, ""task"": ""..."", ""resource"": ""optional url or book"", ""estimatedHours"": 2 }}],
  ""week3"": [{{ ""day"": 1, ""task"": ""..."", ""resource"": ""..."", ""estimatedHours"": 2 }}],
  ""week4"": [{{ ""day"": 1, ""task"": ""..."", ""resource"": ""..."", ""estimatedHours"": 2 }}]
}}

Each week should have 5 tasks (Day 1–5). Tasks must be specific, actionable, and build on each other.
Week 2: deepen fundamentals. Week 3: build a project. Week 4: interview prep + portfolio polish.";

            var raw = await _ai.Generate(AiModels.Parser, aiPrompt);
            week2 = raw?["week2"] as JsonArray ?? new JsonArray();
            week3 = raw?["week3"] as JsonArray ?? new JsonArray();
            week4 = raw?["week4"] as JsonArray ?? new JsonArray();
        }
        catch (Exception err)
        {
            _logger.LogWarning("[PrepRoadmap] AI week generation failed: {Msg}", err.Message);
        }

        var record = new PrepRoadmap
        {
            UserId = userId,
            ResumeId = resumeId,
            Domain = domain,
            Week1 = week1.DeepClone(),
            Week2 = week2.DeepClone(),
            Week3 = week3.DeepClone(),
            Week4 = week4.DeepClone(),
            MatchedSkills = ToJsonArray(matchedSkills),
            MissingSkills = ToJsonArray(missingSkills),
        };
        _db.PrepRoadmaps.Add(record);
        await _db.SaveChangesAsync();

        return new
        {
            id = record.Id,
            domain,
            week1,
            week2,
            week3,
            week4,
            matchedSkills,
            missingSkills,
        };
    }

    // ── Personalized Roadmap (from questionnaire) ───────────────────────────────

    public async Task<object> GeneratePersonalizedRoadmap(
        string userId, string? resumeId, string? sessionId,
        string? targetCompany, int dsaLevel = 3, int sdLevel = 3)
    {
        var matchedSkills = new List<string>();
        var missingSkills = new List<string>();

        // Pull skill context from existing chat session
        if (!string.IsNullOrEmpty(sessionId))
        {
            try
            {
                var session = await _db.ChatSessions.AsNoTracking()
                    .FirstOrDefaultAsync(c => c.Id == sessionId && c.UserId == userId);
                if (session != null)
                {
                    matchedSkills = JsonUtil.StringList(session.MatchedSkills);
                    missingSkills = JsonUtil.StringList(session.MissingSkills);
                }
            }
            catch (Exception err)
            {
                _logger.LogWarning("[PrepRoadmap] Could not load session context: {Msg}", err.Message);
            }
        }

        var domain = DetectDomain(matchedSkills, missingSkills);
        var week1 = BuildWeek1(missingSkills, matchedSkills);

        var companyNote = !string.IsNullOrEmpty(targetCompany) ? $"The user is targeting {targetCompany}." : "";
        var levelNote = $"Candidate DSA level: {dsaLevel}/5, System Design level: {sdLevel}/5.";
        var intensityNote = dsaLevel >= 4 || sdLevel >= 4
            ? "Include challenging LeetCode-style problems and deep system design topics."
            : dsaLevel <= 2
                ? "Start with basic data structures — arrays, strings, hashmaps."
                : "Cover medium-difficulty DSA and mid-level system design.";

        JsonArray week2 = new(), week3 = new(), week4 = new();

        try
        {
            var aiPrompt = $@"You are a career coach building a personalised 4-week interview prep plan.

Domain: {domain}
Skills the candidate has: {(matchedSkills.Count > 0 ? string.Join(", ", matchedSkills.Take(8)) : "general programming")}
Skill gaps to address: {(missingSkills.Count > 0 ? string.Join(", ", missingSkills.Take(8)) : "problem-solving")}
{companyNote}
{levelNote}
{intensityNote}

Return ONLY valid JSON with this exact shape (no markdown, no explanation):
{{
  ""week2"": [{{""day"":1,""task"":""..."",""resource"":""optional url or book title"",""estimatedHours"":2}}],
  ""week3"": [{{""day"":1,""task"":""..."",""resource"":""..."",""estimatedHours"":2}}],
  ""week4"": [{{""day"":1,""task"":""..."",""resource"":""..."",""estimatedHours"":2}}]
}}
Each week has exactly 5 tasks (Day 1–5).
Week 2: deepen fundamentals and solve practice problems.
Week 3: build a mini-project or solve harder problems.
Week 4: mock interviews, system design practice, resume polish for {targetCompany ?? "the target role"}.";

            var raw = await _ai.Generate(AiModels.Parser, aiPrompt);
            week2 = raw?["week2"] as JsonArray ?? new JsonArray();
            week3 = raw?["week3"] as JsonArray ?? new JsonArray();
            week4 = raw?["week4"] as JsonArray ?? new JsonArray();
        }
        catch (Exception err)
        {
            _logger.LogWarning("[PrepRoadmap] Personalized AI generation failed: {Msg}", err.Message);
        }

        var record = new PrepRoadmap
        {
            UserId = userId,
            ResumeId = resumeId,
            ChatSessionId = sessionId,
            Domain = domain,
            Week1 = week1.DeepClone(),
            Week2 = week2.DeepClone(),
            Week3 = week3.DeepClone(),
            Week4 = week4.DeepClone(),
            MatchedSkills = ToJsonArray(matchedSkills),
            MissingSkills = ToJsonArray(missingSkills),
        };
        _db.PrepRoadmaps.Add(record);
        await _db.SaveChangesAsync();

        // Link roadmap back to chat session
        if (!string.IsNullOrEmpty(sessionId))
        {
            await _db.ChatSessions
                .Where(c => c.Id == sessionId && c.UserId == userId)
                .ExecuteUpdateAsync(s => s.SetProperty(c => c.RoadmapId, record.Id));
        }

        return new
        {
            id = record.Id,
            domain,
            week1,
            week2,
            week3,
            week4,
            matchedSkills,
            missingSkills,
            targetCompany,
            dsaLevel,
            sdLevel,
        };
    }

    public async Task MarkRoadmapProgress(string roadmapId, string userId, int week, int taskIndex, bool completed)
    {
        var roadmap = await _db.PrepRoadmaps.AsNoTracking().FirstOrDefaultAsync(r => r.Id == roadmapId);
        if (roadmap == null) throw new NotFoundException("Roadmap not found");
        if (roadmap.UserId != userId) throw new ForbiddenException();

        // Upsert on (roadmapId, week, taskIndex)
        var progress = await _db.PrepRoadmapProgresses
            .FirstOrDefaultAsync(p => p.RoadmapId == roadmapId && p.Week == week && p.TaskIndex == taskIndex);
        if (progress == null)
        {
            _db.PrepRoadmapProgresses.Add(new PrepRoadmapProgress
            {
                RoadmapId = roadmapId,
                UserId = userId,
                Week = week,
                TaskIndex = taskIndex,
                Completed = completed,
                CompletedAt = completed ? DateTime.UtcNow : null,
            });
        }
        else
        {
            progress.Completed = completed;
            progress.CompletedAt = completed ? DateTime.UtcNow : null;
        }
        await _db.SaveChangesAsync();
    }

    public async Task<object> GetRoadmapWithProgress(string roadmapId, string userId)
    {
        var roadmap = await _db.PrepRoadmaps.AsNoTracking()
            .Include(r => r.Progress.Where(p => p.UserId == userId))
            .FirstOrDefaultAsync(r => r.Id == roadmapId);
        if (roadmap == null) throw new NotFoundException("Roadmap not found");
        if (roadmap.UserId != userId) throw new ForbiddenException();
        return roadmap;
    }

    private static string DetectDomain(List<string> matchedSkills, List<string> missingSkills)
    {
        var allSkills = matchedSkills.Concat(missingSkills).Select(s => s.ToLowerInvariant()).ToList();

        string best = "fullstack";
        var bestScore = 0;
        foreach (var (domain, keywords) in DomainSkills)
        {
            var score = keywords.Count(k => allSkills.Any(s => s.Contains(k)));
            if (score > bestScore)
            {
                bestScore = score;
                best = domain;
            }
        }
        return bestScore > 0 ? best : "fullstack";
    }

    private static JsonArray BuildWeek1(List<string> missingSkills, List<string> matchedSkills)
    {
        var gap = missingSkills.Take(3).ToList();
        var strong = matchedSkills.Take(2).ToList();
        string Gap(int i, string fallback) => i < gap.Count ? gap[i] : fallback;
        string Strong(int i, string fallback) => i < strong.Count ? strong[i] : fallback;

        JsonObject Task(int day, string task, int hours) => new()
        {
            ["day"] = day,
            ["task"] = task,
            ["estimatedHours"] = hours,
        };

        return new JsonArray(
            Task(1, $"Audit your resume and identify gaps: focus on {Gap(0, "core skills")}", 1),
            Task(2, $"Study {Gap(0, "the primary missing skill")} — read docs + complete a tutorial", 3),
            Task(3, gap.Count > 1
                ? $"Explore {gap[1]} — build a minimal working example"
                : $"Deepen {Strong(0, "your strongest skill")} with advanced patterns", 3),
            Task(4, $"Apply {Strong(0, "your skills")} in a small project combining what you learned this week", 4),
            Task(5, "Review job description keywords and map them to your skills — update resume bullets", 2));
    }

    private static JsonArray ToJsonArray(List<string> items)
        => new(items.Select(s => (JsonNode)JsonValue.Create(s)!).ToArray());

    // ── Cover Letter ────────────────────────────────────────────────────────────

    // ── Company-specific prep pack (Phase 14.3) ────────────────────────────────

    /// <summary>
    /// Turns a target company (+ role, + the candidate's skills) into a focused interview
    /// prep pack: a brief, the values they screen for, a typical interview loop, focus areas,
    /// a company-flavoured question set, and tips. Schema-enforced (13.4); cached (13.4) so
    /// the same company+role returns instantly on repeat.
    /// </summary>
    public async Task<object> GeneratePrepPack(string userId, string? resumeId, string? sessionId, string targetCompany, string? role)
    {
        // Best-effort skill context from a chat session, else the resume.
        var skills = new List<string>();
        if (!string.IsNullOrEmpty(sessionId))
        {
            var session = await _db.ChatSessions.AsNoTracking()
                .FirstOrDefaultAsync(c => c.Id == sessionId && c.UserId == userId);
            if (session != null) skills = JsonUtil.StringList(session.MatchedSkills);
        }
        if (skills.Count == 0 && !string.IsNullOrEmpty(resumeId))
        {
            var resume = await _db.Resumes.AsNoTracking()
                .FirstOrDefaultAsync(r => r.Id == resumeId && r.UserId == userId);
            if (resume == null) throw new ForbiddenException("Resume not found or access denied");
            skills = JsonUtil.StringList(resume.Skills);
        }

        var roleNote = string.IsNullOrWhiteSpace(role) ? "a software engineering role" : role!.Trim();
        var skillNote = skills.Count > 0 ? $"The candidate's key skills: {string.Join(", ", skills.Take(12))}." : "";

        var prompt = $@"You are an interview coach who has prepared many candidates for {targetCompany}.

## Task
Create a focused interview prep pack for a candidate targeting {roleNote} at {targetCompany}.
{skillNote}
Base it on how {targetCompany} is widely known to interview. Be specific to THIS company — not generic advice.

## Format
Return ONLY this JSON (no markdown fences):
{{
  ""brief"": ""<2-3 sentences: what {targetCompany} values in candidates and the character of their process>"",
  ""values"": [""<a principle or trait they screen for>""],
  ""interviewLoop"": [""<each stage of a typical loop, e.g. 'Recruiter screen', 'Technical phone screen (DSA)', 'Onsite: system design'>""],
  ""focusAreas"": [ {{ ""area"": ""<topic to prioritise>"", ""why"": ""<why it matters for {targetCompany}>"" }} ],
  ""questions"": [ {{ ""question"": ""<a realistic interview question for this company + role>"", ""category"": ""<coding|system-design|behavioural|domain>"", ""difficulty"": ""<easy|medium|hard>"" }} ],
  ""tips"": [ ""<a specific, actionable preparation tip>"" ]
}}
Limits: 3-6 values, 3-6 loop stages, 3-5 focusAreas, 6-10 questions, 3-5 tips.";

        var spec = new JsonSchemaSpec { Name = "prepPack" }
            .Require("brief", JsonSchemaSpec.JKind.String)
            .Require("values", JsonSchemaSpec.JKind.Array)
            .Require("interviewLoop", JsonSchemaSpec.JKind.Array)
            .Require("focusAreas", JsonSchemaSpec.JKind.Array, new[] { "area", "why" })
            .Require("questions", JsonSchemaSpec.JKind.Array, new[] { "question", "category", "difficulty" })
            .Require("tips", JsonSchemaSpec.JKind.Array);

        var raw = await _ai.GenerateSchema(AiModels.Question, prompt, spec);

        return new
        {
            company = targetCompany,
            role = roleNote,
            brief = raw?["brief"]?.ToString() ?? "",
            values = JsonUtil.StringList(raw?["values"]),
            interviewLoop = JsonUtil.StringList(raw?["interviewLoop"]),
            focusAreas = raw?["focusAreas"]?.DeepClone() ?? new JsonArray(),
            questions = raw?["questions"]?.DeepClone() ?? new JsonArray(),
            tips = JsonUtil.StringList(raw?["tips"]),
        };
    }

    public async Task<string> GenerateCoverLetter(
        string resumeId, string jobDescription, string tone = "professional", string language = "en",
        string? userId = null)
    {
        var resume = await _db.Resumes.AsNoTracking().FirstOrDefaultAsync(r => r.Id == resumeId);
        if (resume == null) throw new NotFoundException("Resume not found");
        if (string.IsNullOrEmpty(userId) || resume.UserId != userId) throw new ForbiddenException();

        var toneInstructions = new Dictionary<string, string>
        {
            ["professional"] = "Write in a formal, polished tone suitable for large enterprises and traditional industries.",
            ["startup"] = "Write in an energetic, concise tone that conveys passion and adaptability — ideal for early-stage startups.",
            ["faang"] = "Write with precision and impact, emphasising measurable achievements and technical depth — ideal for Big Tech roles.",
            ["concise"] = "Write a very short (3–4 sentence) cover letter — name, top skills, key achievement, and eagerness to interview.",
        };

        var skillList = string.Join(", ", JsonUtil.StringList(resume.Skills).Take(12));
        var langNote = language != "en"
            ? $"\nIMPORTANT: Write the entire cover letter in {LangNames.GetValueOrDefault(language, language)}. Do not mix languages."
            : "";

        // RAG grounding (13.2): pull the candidate's own achievements most relevant to
        // this JD so the letter cites real accomplishments instead of inventing them.
        var groundingBlock = "";
        if (userId != null)
        {
            var bullets = await _rag.RetrieveGrounding(userId, resumeId, jobDescription, limit: 6);
            if (bullets.Count > 0)
            {
                groundingBlock =
                    "\n\nThe candidate's REAL achievements from their resume (draw the concrete example from THESE — " +
                    "quote or paraphrase, never invent facts or numbers not present here):\n" +
                    string.Join("\n", bullets.Select(b => $"- {b}"));
            }
        }

        var prompt = $@"You are an expert career coach writing a cover letter for a job application.

Candidate profile:
- Name: {resume.Name ?? "the candidate"}
- Skills: {skillList}
- Experience: {(string.IsNullOrEmpty(resume.Experience) ? "not specified" : resume.Experience)}
- Summary: {resume.Summary ?? "not provided"}{groundingBlock}

Job description (first 1500 chars):
{jobDescription.Substring(0, Math.Min(jobDescription.Length, 1500))}

Tone instruction: {toneInstructions.GetValueOrDefault(tone, toneInstructions["professional"])}

Write a compelling cover letter. Include:
1. Opening hook that references the specific role
2. 2–3 sentences on why the candidate is a strong fit (use actual skills from their profile)
3. One concrete achievement or project — {(groundingBlock.Length > 0 ? "use one of the REAL achievements listed above, not an invented one" : "infer from the resume summary if needed")}
4. Brief closing with a call to action

Return ONLY the cover letter text. No subject line, no JSON, no markdown fences.{langNote}";

        // GenerateText — no JSON mode, returns the cover letter as clean prose
        return await _ai.GenerateText(AiModels.Parser, prompt);
    }

    // ── Phase 12.2: Multi-JD comparison (combined skill-gap heatmap) ────────────

    /// <summary>
    /// Scores one resume against up to 5 target JDs and folds the per-JD matched/missing
    /// skills into a single heatmap: every skill × every JD, plus per-JD headline scores.
    /// Runs the matches sequentially to avoid overwhelming the local reasoner model.
    /// </summary>
    public async Task<object> CompareJds(string userId, string resumeId, List<(string label, string jd)> jobs)
    {
        var resume = await _db.Resumes.AsNoTracking().FirstOrDefaultAsync(r => r.Id == resumeId);
        if (resume == null) throw new NotFoundException("Resume not found");
        if (resume.UserId != userId) throw new ForbiddenException();

        var skills = CleanSkills(JsonUtil.StringList(resume.Skills));
        if (skills.Count == 0) throw new BadRequestException("Resume has no parsed skills to compare");

        var jobResults = new List<object>();
        var jobScores = new List<double>();
        // skill (lower) -> (display name, per-JD status array)
        var matrix = new Dictionary<string, (string display, string[] statuses)>(StringComparer.OrdinalIgnoreCase);

        void Mark(int jobIndex, int jobCount, IEnumerable<string> list, string status)
        {
            foreach (var raw in list)
            {
                var skill = raw?.Trim();
                if (string.IsNullOrEmpty(skill) || skill.Length < 2) continue;
                if (!matrix.TryGetValue(skill, out var entry))
                {
                    entry = (skill, Enumerable.Repeat("na", jobCount).ToArray());
                    matrix[skill] = entry;
                }
                // "have" wins over "gap"/"nice" if a later JD lists it differently
                var current = entry.statuses[jobIndex];
                if (current == "have") continue;
                if (current == "gap" && status == "nice") continue;
                entry.statuses[jobIndex] = status;
            }
        }

        for (var i = 0; i < jobs.Count; i++)
        {
            var (label, jd) = jobs[i];
            var match = await _jobService.MatchJob(skills, jd, resume.Id);

            var matched = JsonUtil.StringList(match.MatchedSkills);
            var missing = JsonUtil.StringList(match.MissingSkills);
            var nice = JsonUtil.StringList(match.NiceToHaveSkills);

            Mark(i, jobs.Count, matched, "have");
            Mark(i, jobs.Count, missing, "gap");
            Mark(i, jobs.Count, nice, "nice");

            jobScores.Add(match.MatchScore);
            jobResults.Add(new
            {
                label = string.IsNullOrWhiteSpace(label) ? $"JD {i + 1}" : label,
                matchScore = match.MatchScore,
                matchedCount = matched.Count,
                missingCount = missing.Count,
                summary = match.Summary,
            });
        }

        // Build the ranked skill rows: high demand + unmet first (biggest leverage).
        var skillRows = matrix.Values
            .Select(v =>
            {
                var demand = v.statuses.Count(s => s is "have" or "gap" or "nice");
                var haveCount = v.statuses.Count(s => s == "have");
                var gapCount = v.statuses.Count(s => s is "gap" or "nice");
                return new { skill = v.display, statuses = v.statuses, demand, haveCount, gapCount };
            })
            .OrderByDescending(r => r.gapCount)   // unmet demand = learning priority
            .ThenByDescending(r => r.demand)
            .ThenBy(r => r.skill, StringComparer.OrdinalIgnoreCase)
            .ToList();

        var avgScore = jobScores.Count > 0 ? Math.Round(jobScores.Average()) : 0;

        return new
        {
            resumeId = resume.Id,
            resumeName = resume.Name,
            jobs = jobResults,
            skills = skillRows,
            avgMatchScore = avgScore,
        };
    }
}
