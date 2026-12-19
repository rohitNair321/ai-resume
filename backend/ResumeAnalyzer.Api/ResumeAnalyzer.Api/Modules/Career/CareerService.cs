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

    /// <summary>Replays a SHA-256 deduplicated pipeline result over SSE with zero LLM calls (P1.8).</summary>
    public async Task ReplayPipelineStream(CachedPipelineReplay replay, HttpResponse res, CancellationToken ct = default)
    {
        _logger.LogInformation("[Pipeline] SHA-256 dedup hit — replaying cached analysis over SSE");
        await _ai.SetupSse(res);
        try
        {
            ct.ThrowIfCancellationRequested();
            await SendPipelineEvent(res, new { type = "resume", status = "completed", data = replay.ResumePayload });
            await SendPipelineEvent(res, new { type = "jobMatch", status = "completed", data = replay.JobMatchData });
            await SendPipelineEvent(res, new { type = "questions", status = "completed", data = replay.QuestionsResponse });
            if (replay.GapData != null)
                await SendPipelineEvent(res, new { type = "gap", status = "completed", data = replay.GapData });
            else
                await SendPipelineEvent(res, new { type = "gap", status = "failed", message = "Gap analysis skipped" });
            await _ai.SseEvent(res, "done", new { success = true, cached = true });
        }
        catch (OperationCanceledException)
        {
            _logger.LogInformation("[Pipeline] client disconnected during cached replay");
        }
        finally
        {
            try { await res.CompleteAsync(); } catch { }
        }
    }

    public async Task FullPipelineStream(
        IFormFile? file,
        string jobDescription,
        HttpResponse res,
        string? userId,
        string? sessionId,
        CancellationToken ct = default,
        Action<CachedPipelineReplay>? onCompleted = null,
        string? existingResumeId = null)
    {
        _logger.LogInformation("[Pipeline] stream called, file={File}, existingResumeId={ResumeId}, jd={Jd}",
            file?.FileName, existingResumeId ?? "-", jobDescription?.Substring(0, Math.Min(jobDescription?.Length ?? 0, 30)));
        await _ai.SetupSse(res);

        var currentStep = "resume";

        try
        {
            ct.ThrowIfCancellationRequested();

            // ── STEP 1: Parse resume (or reuse already-parsed saved resume) ──
            currentStep = "resume";
            await SendPipelineEvent(res, new { type = "resume", status = "started" });

            ExtractResumeResult resume;
            if (!string.IsNullOrWhiteSpace(existingResumeId))
            {
                var saved = await _resumeService.GetParsedResume(existingResumeId, userId, sessionId);
                resume = new ExtractResumeResult
                {
                    Id = saved.Id,
                    Name = saved.Name ?? "Unknown",
                    Email = saved.Email,
                    Phone = saved.Phone,
                    Location = saved.Location,
                    Summary = saved.Summary,
                    Experience = saved.Experience,
                    Skills = JsonUtil.StringList(saved.Skills),
                };
            }
            else
            {
                resume = await _resumeService.ExtractResume(file!, userId, sessionId);
            }
            ct.ThrowIfCancellationRequested();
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

            var resumePayload = new
            {
                id = resume.Id,
                name = resume.Name,
                skills,
                skillCount = skills.Count,
                experience = resume.Experience,
            };
            await SendPipelineEvent(res, new
            {
                type = "resume",
                status = "completed",
                data = resumePayload,
            });

            ct.ThrowIfCancellationRequested();

            // ── STEPS 2 & 3 (PARALLEL): Job match + Question generation ──────
            // JobService.MatchJob has zero AppDbContext dependency while InterviewService.GenerateQuestions
            // owns the single scoped DbContext, so running both LLM calls concurrently is EF-safe
            // and trims ~35-45% off total pipeline latency. SSE events are emitted in strict
            // sequential order after each task resolves to keep the frontend 5-stage stepper smooth.
            currentStep = "jobMatch";
            await SendPipelineEvent(res, new { type = "jobMatch", status = "started" });

            var jobMatchTask = Task.Run(async () =>
            {
                try
                {
                    return await _jobService.MatchJob(
                        skills,
                        jobDescription ?? "",
                        resume.Id,
                        resume.Summary,
                        resume.Experience);
                }
                catch (OperationCanceledException) { throw; }
                catch (Exception err)
                {
                    _logger.LogError("[Pipeline] job match failed: {Msg}", err.Message);
                    return new JobMatchResult
                    {
                        MatchScore = 0,
                        MatchedSkills = new JsonArray(),
                        MissingSkills = new JsonArray(skills.Select(s => (JsonNode)JsonValue.Create(s)!).ToArray()),
                        Summary = "Job match evaluation failed. Please try again.",
                    };
                }
            }, ct);

            var questionsTask = Task.Run(async () =>
            {
                try
                {
                    return await _interviewService.GenerateQuestions(skills, resumeId: resume.Id, sessionId: sessionId, userId: userId);
                }
                catch (OperationCanceledException) { throw; }
                catch (Exception err)
                {
                    _logger.LogError("[Pipeline] question generation failed: {Msg}", err.Message);
                    return new InterviewService.GenerateQuestionsResult
                    {
                        Questions = new JsonArray(),
                        TotalCount = 0,
                        SkillsCovered = new JsonArray(skills.Select(s => (JsonNode)JsonValue.Create(s)!).ToArray()),
                    };
                }
            }, ct);

            var jobMatch = await jobMatchTask;
            ct.ThrowIfCancellationRequested();
            var jobMatchData = jobMatch.ToData();
            await SendPipelineEvent(res, new { type = "jobMatch", status = "completed", data = jobMatchData });

            currentStep = "questions";
            await SendPipelineEvent(res, new { type = "questions", status = "started" });

            var questions = await questionsTask;
            ct.ThrowIfCancellationRequested();
            // NestJS sent the whole { statusCode, message, data } wrapper as the event payload
            var questionsResponse = questions.ToResponse();
            await SendPipelineEvent(res, new { type = "questions", status = "completed", data = questionsResponse });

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

                ct.ThrowIfCancellationRequested();
                await SendPipelineEvent(res, new { type = "gap", status = "completed", data = gapResult });
            }
            catch (OperationCanceledException) { throw; }
            catch (Exception err)
            {
                _logger.LogWarning("[Pipeline] gap analysis failed (non-fatal): {Msg}", err.Message);
                await SendPipelineEvent(res, new { type = "gap", status = "failed", message = "Gap analysis skipped" });
            }

            // Store SHA-256 replay snapshot so repeat uploads within 24h don't burn tokens again.
            onCompleted?.Invoke(new CachedPipelineReplay
            {
                ResumePayload = resumePayload,
                JobMatchData = jobMatchData,
                QuestionsResponse = questionsResponse,
                GapData = gapResult,
            });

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
        catch (OperationCanceledException)
        {
            _logger.LogInformation("[Pipeline] client disconnected at step={Step} — aborted remaining AI steps", currentStep);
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

    /// <summary>
    /// Attaches a target Job Description to an existing Resume-Only Audit report,
    /// computing fresh Role Fit + Skill Gaps without re-uploading the PDF.
    /// </summary>
    public async Task<object> MatchExistingResumeToJd(
        string resumeId,
        string jobDescription,
        string? chatSessionId,
        string? userId,
        string? sessionToken,
        CancellationToken ct = default)
    {
        var resume = await _db.Resumes.AsNoTracking().FirstOrDefaultAsync(r => r.Id == resumeId, ct)
            ?? throw new NotFoundException("Resume not found");

        var isOwner = (userId != null && resume.UserId == userId)
            || (userId == null && !string.IsNullOrWhiteSpace(sessionToken) && resume.UserId == null && resume.SessionId == sessionToken);
        if (!isOwner)
            throw new ForbiddenException("Access denied to this resume");

        var skills = CleanSkills(JsonUtil.StringList(resume.Skills));
        var jd = jobDescription.Trim();

        var jobMatch = await _jobService.MatchJob(skills, jd, resume.Id, resume.Summary, resume.Experience);
        ct.ThrowIfCancellationRequested();

        GapAnalysisResult? gapResult = null;
        try
        {
            gapResult = await _gapService.AnalyzeGaps(
                resume.Id,
                userId,
                chatSessionId,
                JsonUtil.StringList(jobMatch.MatchedSkills),
                JsonUtil.StringList(jobMatch.MissingSkills),
                jd);
        }
        catch (OperationCanceledException) { throw; }
        catch (Exception err)
        {
            _logger.LogWarning("[MatchJd] gap analysis failed (non-fatal): {Msg}", err.Message);
        }

        if (!string.IsNullOrWhiteSpace(chatSessionId) && userId != null)
        {
            var chat = await _db.ChatSessions.FirstOrDefaultAsync(c => c.Id == chatSessionId && c.UserId == userId, ct);
            if (chat != null)
            {
                var firstLine = jd.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)
                    .Select(l => l.Trim())
                    .FirstOrDefault();
                if (!string.IsNullOrWhiteSpace(firstLine))
                    chat.Title = firstLine.Length > 52 ? $"{firstLine[..49]}…" : firstLine;
                chat.JobDescription = jd;
                chat.MatchScore = jobMatch.MatchScore;
                chat.MatchedSkills = jobMatch.MatchedSkills.DeepClone();
                chat.MissingSkills = jobMatch.MissingSkills.DeepClone();
                chat.Summary = jobMatch.Summary;
                if (gapResult != null) chat.GapAnalysisId = gapResult.Id;
                await _db.SaveChangesAsync(ct);
            }
        }

        return new
        {
            jobMatch = jobMatch.ToData(),
            gapAnalysis = gapResult,
        };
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
        return FormatPrepPlan(roadmap);
    }

    // ── Sprint 2 Point #6: 4-Week Daily Prep Plan ─────────────────────────────

    public static (string TierLabel, string DepthGuidance) BuildExperienceCalibration(int yearsExperience, string? seniorityLevel = null)
    {
        var level = (seniorityLevel ?? "").Trim().ToLowerInvariant();
        if (yearsExperience <= 1 || level is "intern" or "junior")
            return ("Foundational (0–2 yrs)", "Focus on crystal-clear fundamentals, core framework lifecycle/APIs, clean coding patterns, debugging basics, and common fresher-to-junior interview questions.");
        if (yearsExperience <= 5 || level == "mid")
            return ("Mid-Level (2–5 yrs)", "Progress from core internals (lifecycle, DI, async, state management, SQL indexing) to production debugging, testing, API design, and mid-level trade-off questions.");
        if (yearsExperience <= 9 || level == "senior")
            return ("Senior (6–9 yrs)", "Emphasize deep framework internals, concurrency/memory/performance tuning, architecture patterns, security, observability, and senior system-design trade-offs.");
        return ("Lead / Staff (10+ yrs)", "Focus on large-scale architecture, cross-team technical strategy, distributed reliability, bottlenecks, migration playbooks, and principal-level trade-off framing.");
    }

    public static JsonArray NormalizePrepPlanWeek(JsonNode? rawWeek, int weekNumber, List<string> fallbackSkills)
    {
        var result = new JsonArray();
        var defaultDiff = weekNumber switch
        {
            1 => "fundamentals",
            2 => "intermediate",
            3 => "advanced",
            _ => "interview-ready",
        };

        if (rawWeek is JsonArray arr)
        {
            var dayNum = 1;
            foreach (var item in arr)
            {
                if (item is not JsonObject obj) continue;
                var topic = (obj["topic"]?.ToString() ?? obj["task"]?.ToString() ?? "").Trim();
                if (topic.Length == 0) continue;

                var subtopics = new JsonArray();
                if (obj["subtopics"] is JsonArray rawSubs)
                {
                    foreach (var s in rawSubs)
                    {
                        var st = s?.ToString()?.Trim();
                        if (!string.IsNullOrEmpty(st)) subtopics.Add(JsonValue.Create(st));
                    }
                }

                var mins = (int)JsonUtil.Num(obj, "estimatedMinutes", 0);
                if (mins <= 0)
                {
                    var hrs = JsonUtil.Num(obj, "estimatedHours", 1);
                    mins = (int)Math.Clamp(Math.Round(hrs * 60), 30, 120);
                }
                else
                {
                    mins = Math.Clamp(mins, 30, 120);
                }

                var normalized = new JsonObject
                {
                    ["day"] = dayNum,
                    ["topic"] = topic,
                    ["subtopics"] = subtopics,
                    ["goal"] = (obj["goal"]?.ToString() ?? obj["summary"]?.ToString() ?? "Master key concepts and practice explaining trade-offs clearly.").Trim(),
                    ["estimatedMinutes"] = mins,
                    ["difficulty"] = string.IsNullOrWhiteSpace(obj["difficulty"]?.ToString()) ? defaultDiff : obj["difficulty"]!.ToString().Trim().ToLowerInvariant(),
                    ["task"] = topic, // legacy compatibility
                    ["estimatedHours"] = Math.Round(mins / 60.0, 1),
                };

                if (obj["studyGuide"] is JsonObject sg)
                    normalized["studyGuide"] = sg.DeepClone();

                result.Add(normalized);
                dayNum++;
                if (dayNum > 5) break;
            }
        }

        // Guarantee 5 focused daily sessions per week even if LLM returned fewer items
        var primarySkill = fallbackSkills.Count > 0 ? fallbackSkills[0] : "Core Stack";
        while (result.Count < 5)
        {
            var day = result.Count + 1;
            var skill = fallbackSkills.Count > 0 ? fallbackSkills[(day - 1 + weekNumber) % fallbackSkills.Count] : primarySkill;
            var topic = weekNumber switch
            {
                1 => $"{skill}: Core Concepts & Internals",
                2 => $"{skill}: Patterns, Architecture & State",
                3 => $"{skill}: Performance, Debugging & Security",
                _ => $"{skill}: Interview Scenarios & Trade-offs",
            };
            result.Add(new JsonObject
            {
                ["day"] = day,
                ["topic"] = topic,
                ["subtopics"] = new JsonArray(
                    JsonValue.Create("Key mental model & lifecycle"),
                    JsonValue.Create("Common production pitfalls"),
                    JsonValue.Create("Top interview follow-up questions")),
                ["goal"] = $"Revise {skill} fundamentals and articulate real-world trade-offs in 60 minutes.",
                ["estimatedMinutes"] = 60,
                ["difficulty"] = defaultDiff,
                ["task"] = topic,
                ["estimatedHours"] = 1.0,
            });
        }

        return result;
    }

    private static object FormatPrepPlan(PrepRoadmap r)
    {
        var skills = JsonUtil.StringList(r.MatchedSkills);
        var w1 = NormalizePrepPlanWeek(r.Week1, 1, skills);
        var w2 = NormalizePrepPlanWeek(r.Week2, 2, skills);
        var w3 = NormalizePrepPlanWeek(r.Week3, 3, skills);
        var w4 = NormalizePrepPlanWeek(r.Week4, 4, skills);
        var totalTasks = w1.Count + w2.Count + w3.Count + w4.Count;
        var completed = r.Progress.Where(p => p.Completed).Select(p => new { week = p.Week, taskIndex = p.TaskIndex, completedAt = p.CompletedAt }).ToList();

        return new
        {
            id = r.Id,
            resumeId = r.ResumeId,
            domain = r.Domain,
            targetRole = string.IsNullOrWhiteSpace(r.TargetRole) ? "Interview Prep Plan" : r.TargetRole,
            week1 = w1,
            week2 = w2,
            week3 = w3,
            week4 = w4,
            matchedSkills = r.MatchedSkills,
            missingSkills = r.MissingSkills,
            progress = completed,
            completedCount = completed.Count,
            totalCount = totalTasks,
            createdAt = r.CreatedAt,
        };
    }

    public static JsonArray ShuffleQuizQuestions(JsonNode? rawQuiz, int maxQuestions = 10)
    {
        var result = new JsonArray();
        if (rawQuiz is not JsonArray arr) return result;

        foreach (var item in arr)
        {
            if (item is not JsonObject obj) continue;
            var question = obj["question"]?.ToString()?.Trim() ?? "";
            if (question.Length == 0) continue;

            var options = JsonUtil.StringList(obj["options"]).Take(4).ToList();
            if (options.Count < 2) continue;

            var correctIdx = (int)JsonUtil.Num(obj, "correctIndex", 0);
            if (correctIdx < 0 || correctIdx >= options.Count) correctIdx = 0;

            // Fisher-Yates shuffle using CSPRNG so the right answer isn't always option A
            var indices = Enumerable.Range(0, options.Count).ToArray();
            for (var i = indices.Length - 1; i > 0; i--)
            {
                var j = System.Security.Cryptography.RandomNumberGenerator.GetInt32(i + 1);
                (indices[i], indices[j]) = (indices[j], indices[i]);
            }

            var shuffledOpts = new JsonArray();
            var newCorrect = 0;
            for (var i = 0; i < indices.Length; i++)
            {
                shuffledOpts.Add(JsonValue.Create(options[indices[i]]));
                if (indices[i] == correctIdx) newCorrect = i;
            }

            result.Add(new JsonObject
            {
                ["question"] = question,
                ["options"] = shuffledOpts,
                ["correctIndex"] = newCorrect,
                ["explanation"] = obj["explanation"]?.ToString()?.Trim() ?? "",
            });
            if (result.Count >= maxQuestions) break;
        }

        return result;
    }

    /// <summary>
    /// Prepends a lightweight quiz attempt (~120 bytes) and caps history to a rolling window
    /// of the latest <paramref name="maxAttempts"/> records (newest first) to keep JSONB lean.
    /// </summary>
    public static JsonArray AppendQuizAttempt(JsonArray? existing, JsonObject newAttempt, int maxAttempts = 3)
    {
        var highestNumber = 0;
        var prior = new List<JsonObject>();
        if (existing != null)
        {
            foreach (var node in existing)
            {
                if (node is not JsonObject obj) continue;
                var num = int.TryParse(obj["attemptNumber"]?.ToString(), out var parsedNum) ? parsedNum : 0;
                if (num > highestNumber) highestNumber = num;
                prior.Add((JsonObject)obj.DeepClone());
            }
        }

        var stamped = (JsonObject)newAttempt.DeepClone();
        stamped["attemptNumber"] = highestNumber + 1;

        var result = new JsonArray { stamped };
        foreach (var old in prior.Take(Math.Max(0, maxAttempts - 1)))
        {
            result.Add(old);
        }
        return result;
    }

    public async Task<object> GetUserPrepPlans(string userId, CancellationToken ct = default)
    {
        var roadmaps = await _db.PrepRoadmaps.AsNoTracking()
            .Include(r => r.Progress.Where(p => p.UserId == userId))
            .Where(r => r.UserId == userId)
            .OrderByDescending(r => r.CreatedAt)
            .Take(10)
            .ToListAsync(ct);

        var summaries = roadmaps.Select(r =>
        {
            static int CountItems(JsonNode? n) => n is JsonArray a ? a.Count : 0;
            var total = CountItems(r.Week1) + CountItems(r.Week2) + CountItems(r.Week3) + CountItems(r.Week4);
            var done = r.Progress.Count(p => p.Completed);
            return new
            {
                id = r.Id,
                resumeId = r.ResumeId,
                domain = r.Domain,
                targetRole = string.IsNullOrWhiteSpace(r.TargetRole) ? "4-Week Prep Plan" : r.TargetRole,
                completedCount = done,
                totalCount = total,
                createdAt = r.CreatedAt,
            };
        }).ToList();

        var latest = roadmaps.Count > 0 ? FormatPrepPlan(roadmaps[0]) : null;
        return new { plans = summaries, activePlan = latest };
    }

    public const int MaxFreePrepPlansPerUser = 1;
    public const int MaxPremiumPrepPlansPerUser = 5;

    public static void EnforcePrepPlanCap(int existingPlanCount, bool isPremiumOrAdmin)
    {
        var maxAllowed = isPremiumOrAdmin ? MaxPremiumPrepPlansPerUser : MaxFreePrepPlansPerUser;
        if (existingPlanCount >= maxAllowed)
        {
            var message = isPremiumOrAdmin
                ? $"You can keep up to {maxAllowed} active prep plans at a time. Delete an older plan to start a new one."
                : "Free accounts can keep 1 active 4-week prep plan at a time. Delete your current plan first if you want to create a new one.";
            throw new ConflictException(message);
        }
    }

    public async Task<object> GenerateFourWeekPrepPlan(
        string userId,
        string? resumeId,
        string? targetRole,
        int? yearsExperience,
        string? focusSkills,
        bool previewOnly = false,
        bool isPremiumOrAdmin = false,
        CancellationToken ct = default)
    {
        var existingPlanCount = await _db.PrepRoadmaps.AsNoTracking()
            .CountAsync(r => r.UserId == userId, ct);
        EnforcePrepPlanCap(existingPlanCount, isPremiumOrAdmin);
        Data.Resume? resume = null;
        if (!string.IsNullOrWhiteSpace(resumeId))
        {
            resume = await _db.Resumes.AsNoTracking()
                .FirstOrDefaultAsync(r => r.Id == resumeId && r.UserId == userId, ct);
            if (resume == null) throw new ForbiddenException("Resume not found or access denied");
        }
        else if (string.IsNullOrWhiteSpace(targetRole))
        {
            resume = await _db.Resumes.AsNoTracking()
                .Where(r => r.UserId == userId)
                .OrderByDescending(r => r.CreatedAt)
                .FirstOrDefaultAsync(ct);
        }

        var skills = new List<string>();
        if (resume != null) skills.AddRange(CleanSkills(JsonUtil.StringList(resume.Skills)));
        if (!string.IsNullOrWhiteSpace(focusSkills))
        {
            foreach (var s in focusSkills.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                if (!skills.Contains(s, StringComparer.OrdinalIgnoreCase)) skills.Add(s);
            }
        }

        if (skills.Count == 0 && string.IsNullOrWhiteSpace(targetRole))
            throw new BadRequestException("Select a saved resume or enter a target role/stack to build your 4-week plan.");

        var effectiveYears = yearsExperience
            ?? (resume != null && resume.TotalYearsExperience > 0 ? (int)Math.Round(resume.TotalYearsExperience) : 3);
        effectiveYears = Math.Clamp(effectiveYears, 0, 40);

        var (tierLabel, depthGuidance) = BuildExperienceCalibration(effectiveYears, resume?.SeniorityLevel);
        var cleanRole = !string.IsNullOrWhiteSpace(targetRole)
            ? ResumeService.Sanitize(targetRole.Trim())
            : (!string.IsNullOrWhiteSpace(resume?.Name) ? $"{DetectDomain(skills, new())} Interview Prep" : "Software Engineering Interview Prep");

        var resumeSummary = resume?.Summary != null
            ? ResumeService.Sanitize(resume.Summary).Substring(0, Math.Min(resume.Summary.Length, 500))
            : "";
        var resumeExp = resume?.Experience != null
            ? ResumeService.Sanitize(resume.Experience).Substring(0, Math.Min(resume.Experience.Length, 400))
            : $"{effectiveYears} years";

        var prompt = $@"You are a senior technical interview coach designing a practical, bite-sized 4-week daily interview preparation plan.

## Candidate Profile
- Target Role / Focus: {cleanRole}
- Experience: {effectiveYears} years ({tierLabel})
- Resume Skills: {(skills.Count > 0 ? string.Join(", ", skills.Take(16)) : "Infer from target role")}
- Experience Summary: {resumeExp}
{(resumeSummary.Length > 0 ? $"- Profile Summary: {resumeSummary}" : "")}

## Calibration Rules
- {depthGuidance}
- Design **4 progressive weeks**, with **exactly 5 focused 60-minute daily sessions per week** (20 sessions total):
  - **Week 1 (Foundations & Core Internals):** Essential building blocks, lifecycles, language/framework fundamentals (e.g., for Angular: component lifecycle hooks like ngOnInit/ngOnChanges, DI basics, change detection; for .NET: middleware, DI lifetimes, async/await).
  - **Week 2 (Intermediate Patterns & State):** State management (e.g., Signals/NgRx/RxJS), data modeling, APIs, testing, auth & error handling.
  - **Week 3 (Advanced, Performance & Debugging):** Profiling, caching, concurrency, security hardening, scalability, and tricky edge cases.
  - **Week 4 (System Design & Interview Mastery):** End-to-end architecture trade-offs, resume project deep-dives, behavioral stories, and timed mock readiness.
- Every day must be scoped to fit cleanly in **1 hour (60 minutes)** — never cram 5 huge domains into one day.
- Ground topics directly in the candidate's actual skills and target role.

## Format
Return ONLY valid JSON (no markdown fences, no commentary):
{{
  ""targetRole"": ""Concise role title (max 55 chars)"",
  ""week1"": [
    {{
      ""day"": 1,
      ""topic"": ""Short specific session title (max 65 chars)"",
      ""subtopics"": [""3–4 bite-sized bullet points to cover in this 1-hour session""],
      ""goal"": ""1 crisp sentence on what you should be able to explain after this session"",
      ""estimatedMinutes"": 60,
      ""difficulty"": ""fundamentals""
    }}
  ],
  ""week2"": [ ... 5 items with difficulty ""intermediate"" ... ],
  ""week3"": [ ... 5 items with difficulty ""advanced"" ... ],
  ""week4"": [ ... 5 items with difficulty ""interview-ready"" ... ]
}}";

        var raw = await _ai.Generate(AiModels.Reasoner, prompt, ct: ct);

        var resolvedRole = raw?["targetRole"]?.ToString()?.Trim();
        if (string.IsNullOrWhiteSpace(resolvedRole)) resolvedRole = cleanRole;
        if (resolvedRole.Length > 80) resolvedRole = resolvedRole[..80];

        var week1 = NormalizePrepPlanWeek(raw?["week1"], 1, skills);
        var week2 = NormalizePrepPlanWeek(raw?["week2"], 2, skills);
        var week3 = NormalizePrepPlanWeek(raw?["week3"], 3, skills);
        var week4 = NormalizePrepPlanWeek(raw?["week4"], 4, skills);

        var domain = DetectDomain(skills, new List<string>());
        var domainLabel = $"{effectiveYears}y · {tierLabel}";
        var matchedSkillsList = skills.Take(16).ToList();

        if (previewOnly)
        {
            _logger.LogInformation("[PrepPlan] draft generated (previewOnly) userId={UserId} role={Role} yoe={Yoe}",
                userId, resolvedRole, effectiveYears);
            return new
            {
                id = "",
                resumeId = resume?.Id,
                domain = domainLabel,
                targetRole = resolvedRole,
                week1,
                week2,
                week3,
                week4,
                matchedSkills = matchedSkillsList,
                missingSkills = new List<string> { domain },
                progress = Array.Empty<object>(),
                completedCount = 0,
                totalCount = week1.Count + week2.Count + week3.Count + week4.Count,
                createdAt = DateTime.UtcNow,
            };
        }

        var record = new PrepRoadmap
        {
            UserId = userId,
            ResumeId = resume?.Id,
            Domain = domainLabel,
            TargetRole = resolvedRole,
            Week1 = week1,
            Week2 = week2,
            Week3 = week3,
            Week4 = week4,
            MatchedSkills = ToJsonArray(matchedSkillsList),
            MissingSkills = ToJsonArray(new List<string> { domain }),
        };

        _db.PrepRoadmaps.Add(record);
        await _db.SaveChangesAsync(ct);

        _logger.LogInformation("[PrepPlan] generated id={Id} userId={UserId} role={Role} yoe={Yoe}",
            record.Id, userId, resolvedRole, effectiveYears);

        return FormatPrepPlan(record);
    }

    public async Task<object> ConfirmFourWeekPrepPlan(
        string userId,
        ConfirmPrepPlanDto dto,
        bool isPremiumOrAdmin = false,
        CancellationToken ct = default)
    {
        var existingPlanCount = await _db.PrepRoadmaps.AsNoTracking()
            .CountAsync(r => r.UserId == userId, ct);
        EnforcePrepPlanCap(existingPlanCount, isPremiumOrAdmin);
        if (!string.IsNullOrWhiteSpace(dto.ResumeId))
        {
            var ownsResume = await _db.Resumes.AsNoTracking()
                .AnyAsync(r => r.Id == dto.ResumeId && r.UserId == userId, ct);
            if (!ownsResume) throw new ForbiddenException("Resume not found or access denied");
        }

        var cleanSkills = (dto.MatchedSkills ?? new List<string>())
            .Select(s => ResumeService.Sanitize(s).Trim())
            .Where(s => s.Length > 0)
            .Take(16)
            .ToList();

        static JsonArray ToWeekJson(List<ConfirmPrepPlanDayDto> days, int weekNum, List<string> fallbackSkills)
        {
            var raw = new JsonArray();
            foreach (var d in days.Take(5))
            {
                var subs = new JsonArray();
                foreach (var st in (d.Subtopics ?? new List<string>()).Take(6))
                {
                    var cleanSub = ResumeService.Sanitize(st).Trim();
                    if (cleanSub.Length > 0) subs.Add(JsonValue.Create(cleanSub));
                }
                raw.Add(new JsonObject
                {
                    ["day"] = d.Day,
                    ["topic"] = ResumeService.Sanitize(d.Topic).Trim(),
                    ["subtopics"] = subs,
                    ["goal"] = ResumeService.Sanitize(d.Goal ?? "").Trim(),
                    ["estimatedMinutes"] = d.EstimatedMinutes,
                    ["difficulty"] = d.Difficulty,
                });
            }
            return NormalizePrepPlanWeek(raw, weekNum, fallbackSkills);
        }

        var roleTitle = ResumeService.Sanitize(dto.TargetRole).Trim();
        if (roleTitle.Length == 0) roleTitle = "4-Week Interview Prep Plan";
        if (roleTitle.Length > 80) roleTitle = roleTitle[..80];

        var domainLabel = ResumeService.Sanitize(dto.Domain ?? "4-Week Plan").Trim();
        if (domainLabel.Length == 0) domainLabel = "4-Week Plan";

        var record = new PrepRoadmap
        {
            UserId = userId,
            ResumeId = string.IsNullOrWhiteSpace(dto.ResumeId) ? null : dto.ResumeId,
            Domain = domainLabel,
            TargetRole = roleTitle,
            Week1 = ToWeekJson(dto.Week1, 1, cleanSkills),
            Week2 = ToWeekJson(dto.Week2, 2, cleanSkills),
            Week3 = ToWeekJson(dto.Week3, 3, cleanSkills),
            Week4 = ToWeekJson(dto.Week4, 4, cleanSkills),
            MatchedSkills = ToJsonArray(cleanSkills),
            MissingSkills = ToJsonArray(new List<string> { DetectDomain(cleanSkills, new()) }),
        };

        _db.PrepRoadmaps.Add(record);
        await _db.SaveChangesAsync(ct);

        _logger.LogInformation("[PrepPlan] confirmed id={Id} userId={UserId} role={Role}",
            record.Id, userId, roleTitle);

        return FormatPrepPlan(record);
    }

    public async Task<object> GetOrGenerateStudySheet(
        string roadmapId,
        string userId,
        int week,
        int taskIndex,
        CancellationToken ct = default)
    {
        if (week is < 1 or > 4) throw new BadRequestException("week must be between 1 and 4");

        var roadmap = await _db.PrepRoadmaps.FirstOrDefaultAsync(r => r.Id == roadmapId, ct)
            ?? throw new NotFoundException("Prep plan not found");
        if (roadmap.UserId != userId) throw new ForbiddenException();

        var weekNode = week switch
        {
            1 => roadmap.Week1,
            2 => roadmap.Week2,
            3 => roadmap.Week3,
            _ => roadmap.Week4,
        };

        if (weekNode is not JsonArray weekArr || taskIndex < 0 || taskIndex >= weekArr.Count || weekArr[taskIndex] is not JsonObject dayObj)
            throw new BadRequestException("Invalid day selection for this week.");

        // Return cached study guide immediately (0 LLM tokens!) whenever a study sheet is already stored
        if (dayObj["studyGuide"] is JsonObject cachedGuide
            && cachedGuide.Count > 0
            && cachedGuide["keyConcepts"] is JsonArray cachedConcepts && cachedConcepts.Count > 0)
        {
            _logger.LogInformation("[PrepPlan] studySheet cache hit id={Id} w={Week} d={Day}", roadmapId, week, taskIndex + 1);
            return new { cached = true, studyGuide = cachedGuide };
        }

        var topic = dayObj["topic"]?.ToString() ?? dayObj["task"]?.ToString() ?? "Core Topic";
        var subtopics = JsonUtil.StringList(dayObj["subtopics"]);
        var goal = dayObj["goal"]?.ToString() ?? "";
        var skills = JsonUtil.StringList(roadmap.MatchedSkills);

        var prompt = $@"You are a senior staff engineer and technical interview mentor writing a **comprehensive, paginated 60-minute deep-dive lesson** for one day of a 4-week prep plan.

## Session Context
- Target Role: {roadmap.TargetRole ?? "Software Engineer"}
- Experience Calibration: {roadmap.Domain}
- Candidate Stack: {(skills.Count > 0 ? string.Join(", ", skills.Take(10)) : "General Software Engineering")}
- Week {week}, Day {taskIndex + 1} Topic: {topic}
- Subtopics to cover: {(subtopics.Count > 0 ? string.Join("; ", subtopics) : topic)}
- Session Goal: {goal}

## Task
Produce deep, practical, production-grade teaching content designed to genuinely fill a focused 60-minute study session (each concept will be presented across crisp theory + code pages so the learner never scrolls endlessly):
1. `overview`: 3–4 clear sentences explaining what this topic is, why senior interviewers probe it deeply, and how it shapes real architecture.
2. `keyConcepts`: **6 deep, distinct concepts** progressing from fundamentals to advanced internals (e.g., for Dependency Injection: What & Why DI, Injector Hierarchy, providedIn vs Component Providers, InjectionTokens, Factory/Alias Providers, Testing & Tree-Shaking). For EACH concept provide:
   - `title`: crisp heading
   - `explanation`: thorough 4–6 sentences explaining how it works under the hood
   - `whyUseIt`: 2–3 sentences explaining WHY engineers use it (what problem it solves)
   - `whereUsed`: 2 sentences explaining WHERE it is used in real production apps
   - `benefitsAndImpact`: 2 sentences on concrete architectural benefits, maintainability, or performance impact
   - `codeSnippet`: clean 6–14 line realistic code example the learner can copy and practice hands-on in their local IDE (plain text, NO markdown fences inside the JSON string)
   - `keyTakeaway`: 1 punchy sentence to say verbatim in an interview
3. `commonPitfalls`: 3–4 real production bugs or interview traps candidates fall into.
4. `practicePrompt`: One concrete 10–15 minute hands-on coding exercise the candidate can try in their local IDE or sandbox editor.

## Format
Return ONLY valid JSON (no markdown fences, no commentary):
{{
  ""overview"": ""..."",
  ""keyConcepts"": [
    {{
      ""title"": ""..."",
      ""explanation"": ""..."",
      ""whyUseIt"": ""..."",
      ""whereUsed"": ""..."",
      ""benefitsAndImpact"": ""..."",
      ""codeSnippet"": ""..."",
      ""keyTakeaway"": ""...""
    }}
  ],
  ""commonPitfalls"": [""...""],
  ""practicePrompt"": ""...""
}}";

        var raw = await _ai.Generate(AiModels.Reasoner, prompt, ct: ct);

        var existingGuide = dayObj["studyGuide"] as JsonObject;
        var studyGuide = new JsonObject
        {
            ["overview"] = raw?["overview"]?.ToString()?.Trim() ?? $"Deep-dive revision guide for {topic}.",
            ["keyConcepts"] = raw?["keyConcepts"]?.DeepClone() as JsonArray ?? new JsonArray(),
            ["commonPitfalls"] = raw?["commonPitfalls"]?.DeepClone() as JsonArray ?? new JsonArray(),
            ["interviewQuestions"] = raw?["interviewQuestions"]?.DeepClone() as JsonArray ?? new JsonArray(),
            ["quiz"] = existingGuide?["quiz"]?.DeepClone() as JsonArray ?? new JsonArray(),
            ["quizDurationSeconds"] = existingGuide?["quizDurationSeconds"]?.DeepClone() ?? JsonValue.Create(480),
            ["quizAttempts"] = existingGuide?["quizAttempts"]?.DeepClone() as JsonArray ?? new JsonArray(),
            ["practicePrompt"] = raw?["practicePrompt"]?.ToString()?.Trim() ?? $"Explain {topic} aloud in 2 minutes as if answering a senior interviewer.",
            ["generatedAt"] = DateTime.UtcNow.ToString("O"),
        };

        // Persist inside the week's JSONB column (clone root node so EF Core change tracker marks it modified)
        var updatedWeek = (JsonArray)weekArr.DeepClone();
        ((JsonObject)updatedWeek[taskIndex]!)["studyGuide"] = studyGuide.DeepClone();
        switch (week)
        {
            case 1: roadmap.Week1 = updatedWeek; break;
            case 2: roadmap.Week2 = updatedWeek; break;
            case 3: roadmap.Week3 = updatedWeek; break;
            default: roadmap.Week4 = updatedWeek; break;
        }

        await _db.SaveChangesAsync(ct);
        _logger.LogInformation("[PrepPlan] studySheet generated & cached id={Id} w={Week} d={Day}", roadmapId, week, taskIndex + 1);

        return new { cached = false, studyGuide };
    }

    /// <summary>
    /// Lazy-generates &amp; permanently caches 10 deep, interviewer-level MCQs for a Prep Plan day
    /// (dedicated LLM call so both the 6-concept lesson and the 10-question test stay rich with zero truncation).
    /// </summary>
    public async Task<object> GetOrGenerateDayQuiz(
        string roadmapId,
        string userId,
        int week,
        int taskIndex,
        CancellationToken ct = default)
    {
        if (week is < 1 or > 4) throw new BadRequestException("week must be between 1 and 4");

        var roadmap = await _db.PrepRoadmaps.FirstOrDefaultAsync(r => r.Id == roadmapId, ct)
            ?? throw new NotFoundException("Prep plan not found");
        if (roadmap.UserId != userId) throw new ForbiddenException();

        var weekNode = week switch
        {
            1 => roadmap.Week1,
            2 => roadmap.Week2,
            3 => roadmap.Week3,
            _ => roadmap.Week4,
        };

        if (weekNode is not JsonArray weekArr || taskIndex < 0 || taskIndex >= weekArr.Count || weekArr[taskIndex] is not JsonObject dayObj)
            throw new BadRequestException("Invalid day selection for this week.");

        var existingGuide = dayObj["studyGuide"] as JsonObject;
        var existingAttempts = existingGuide?["quizAttempts"] as JsonArray ?? new JsonArray();

        // Return cached 10-question quiz immediately (0 LLM tokens!)
        if (existingGuide?["quiz"] is JsonArray cachedQuiz && cachedQuiz.Count >= 8)
        {
            var cachedDuration = int.TryParse(existingGuide["quizDurationSeconds"]?.ToString(), out var parsedDur) ? parsedDur : 480;
            _logger.LogInformation("[PrepPlan] dayQuiz cache hit id={Id} w={Week} d={Day} count={Count}",
                roadmapId, week, taskIndex + 1, cachedQuiz.Count);
            return new
            {
                cached = true,
                quiz = cachedQuiz,
                quizDurationSeconds = Math.Clamp(cachedDuration, 300, 900),
                quizAttempts = existingAttempts,
            };
        }

        var topic = dayObj["topic"]?.ToString() ?? dayObj["task"]?.ToString() ?? "Core Topic";
        var subtopics = JsonUtil.StringList(dayObj["subtopics"]);
        var skills = JsonUtil.StringList(roadmap.MatchedSkills);

        var conceptTitles = new List<string>();
        if (existingGuide?["keyConcepts"] is JsonArray conceptsArr)
        {
            foreach (var c in conceptsArr)
            {
                var t = c?["title"]?.ToString()?.Trim();
                if (!string.IsNullOrWhiteSpace(t)) conceptTitles.Add(t);
            }
        }

        var prompt = $@"You are a senior technical interviewer designing a **10-question deep conceptual assessment** for a candidate who just completed a 1-hour study module.

## Module Context
- Target Role: {roadmap.TargetRole ?? "Software Engineer"}
- Experience Level: {roadmap.Domain}
- Candidate Stack: {(skills.Count > 0 ? string.Join(", ", skills.Take(10)) : "General Software Engineering")}
- Week {week}, Day {taskIndex + 1} Topic: {topic}
- Subtopics: {(subtopics.Count > 0 ? string.Join("; ", subtopics) : topic)}
- Covered Concepts: {(conceptTitles.Count > 0 ? string.Join("; ", conceptTitles) : topic)}

## Requirements
1. Generate **exactly 10 distinct, high-frequency technical interview multiple-choice questions** progressing from core internals (Q1–Q3) → real production debugging & behavior (Q4–Q7) → senior architecture & trade-off edge cases (Q8–Q10).
2. Avoid trivial surface-level definitions; mirror the exact follow-up scenarios, bugs, and trade-offs real interviewers ask.
3. Each question must have:
   - `question`: clear, specific question (include brief code/behavior scenario where helpful)
   - `options`: array of **4 plausible, distinct options** (avoid joke or obviously absurd distractors)
   - `correctIndex`: integer `0` to `3`
   - `explanation`: 2–3 crisp sentences explaining WHY the right option is correct and why the top distractor fails.
4. `quizDurationMinutes`: integer `6`, `7`, `8`, `9`, or `10` calibrated to the reading & reasoning depth of these 10 questions.

## Format
Return ONLY valid JSON (no markdown fences, no commentary):
{{
  ""quizDurationMinutes"": 8,
  ""quiz"": [
    {{
      ""question"": ""..."",
      ""options"": [""Option A"", ""Option B"", ""Option C"", ""Option D""],
      ""correctIndex"": 2,
      ""explanation"": ""...""
    }}
  ]
}}";

        var raw = await _ai.Generate(AiModels.Reasoner, prompt, ct: ct);

        var shuffledQuiz = ShuffleQuizQuestions(raw?["quiz"], maxQuestions: 10);
        if (shuffledQuiz.Count == 0)
            throw new BadRequestException("Could not generate revision questions right now. Please try again.");

        var rawMins = (int)Math.Round(JsonUtil.Num(raw, "quizDurationMinutes", 0));
        if (rawMins <= 0) rawMins = Math.Clamp((int)Math.Ceiling(shuffledQuiz.Count * 0.8), 5, 10);
        var quizDurationSeconds = Math.Clamp(rawMins, 5, 12) * 60;

        var updatedWeek = (JsonArray)weekArr.DeepClone();
        var updatedDay = (JsonObject)updatedWeek[taskIndex]!;
        var updatedGuide = updatedDay["studyGuide"] is JsonObject sg
            ? (JsonObject)sg.DeepClone()
            : new JsonObject { ["overview"] = $"Deep-dive revision guide for {topic}.", ["keyConcepts"] = new JsonArray(), ["commonPitfalls"] = new JsonArray() };

        updatedGuide["quiz"] = shuffledQuiz.DeepClone();
        updatedGuide["quizDurationSeconds"] = quizDurationSeconds;
        if (updatedGuide["quizAttempts"] is not JsonArray)
            updatedGuide["quizAttempts"] = new JsonArray();

        updatedDay["studyGuide"] = updatedGuide;
        switch (week)
        {
            case 1: roadmap.Week1 = updatedWeek; break;
            case 2: roadmap.Week2 = updatedWeek; break;
            case 3: roadmap.Week3 = updatedWeek; break;
            default: roadmap.Week4 = updatedWeek; break;
        }

        await _db.SaveChangesAsync(ct);
        _logger.LogInformation("[PrepPlan] dayQuiz generated & cached id={Id} w={Week} d={Day} count={Count}",
            roadmapId, week, taskIndex + 1, shuffledQuiz.Count);

        return new
        {
            cached = false,
            quiz = shuffledQuiz,
            quizDurationSeconds,
            quizAttempts = updatedGuide["quizAttempts"],
        };
    }

    /// <summary>
    /// Grades a Prep Plan day-quiz submission server-side against stored answers, appends a lightweight
    /// attempt summary (~120 bytes) to a rolling last-3-attempts buffer inside JSONB, and marks the day complete.
    /// </summary>
    public async Task<object> RecordDayQuizAttempt(
        string roadmapId,
        string userId,
        RecordQuizAttemptDto dto,
        CancellationToken ct = default)
    {
        if (dto.Week is < 1 or > 4) throw new BadRequestException("week must be between 1 and 4");

        var roadmap = await _db.PrepRoadmaps.FirstOrDefaultAsync(r => r.Id == roadmapId, ct)
            ?? throw new NotFoundException("Prep plan not found");
        if (roadmap.UserId != userId) throw new ForbiddenException();

        var weekNode = dto.Week switch
        {
            1 => roadmap.Week1,
            2 => roadmap.Week2,
            3 => roadmap.Week3,
            _ => roadmap.Week4,
        };

        if (weekNode is not JsonArray weekArr || dto.TaskIndex < 0 || dto.TaskIndex >= weekArr.Count || weekArr[dto.TaskIndex] is not JsonObject dayObj)
            throw new BadRequestException("Invalid day selection for this week.");

        if (dayObj["studyGuide"] is not JsonObject existingGuide || existingGuide["quiz"] is not JsonArray storedQuiz || storedQuiz.Count == 0)
            throw new BadRequestException("No quiz found for this day yet.");

        // Server-side authoritative grading (never trust client-computed scores)
        var total = storedQuiz.Count;
        var score = 0;
        var normalizedSelections = new JsonArray();
        for (var i = 0; i < total; i++)
        {
            var sel = i < dto.Selections.Count ? dto.Selections[i] : -1;
            if (sel < -1 || sel > 3) sel = -1;
            normalizedSelections.Add(JsonValue.Create(sel));

            var correctIdx = int.TryParse(storedQuiz[i]?["correctIndex"]?.ToString(), out var parsedCorrect) ? parsedCorrect : 0;
            if (sel == correctIdx) score++;
        }

        var attemptObj = new JsonObject
        {
            ["takenAt"] = DateTime.UtcNow.ToString("O"),
            ["score"] = score,
            ["total"] = total,
            ["timedOut"] = dto.TimedOut,
            ["selections"] = normalizedSelections,
        };

        var updatedWeek = (JsonArray)weekArr.DeepClone();
        var updatedDay = (JsonObject)updatedWeek[dto.TaskIndex]!;
        var updatedGuide = (JsonObject)updatedDay["studyGuide"]!.DeepClone();
        var nextAttempts = AppendQuizAttempt(updatedGuide["quizAttempts"] as JsonArray, attemptObj, maxAttempts: 3);
        updatedGuide["quizAttempts"] = nextAttempts;
        updatedDay["studyGuide"] = updatedGuide;

        switch (dto.Week)
        {
            case 1: roadmap.Week1 = updatedWeek; break;
            case 2: roadmap.Week2 = updatedWeek; break;
            case 3: roadmap.Week3 = updatedWeek; break;
            default: roadmap.Week4 = updatedWeek; break;
        }

        // Automatically record day completion in prep_roadmap_progress
        var existingProgress = await _db.PrepRoadmapProgresses.FirstOrDefaultAsync(
            p => p.RoadmapId == roadmapId && p.UserId == userId && p.Week == dto.Week && p.TaskIndex == dto.TaskIndex, ct);
        if (existingProgress == null)
        {
            _db.PrepRoadmapProgresses.Add(new PrepRoadmapProgress
            {
                RoadmapId = roadmapId,
                UserId = userId,
                Week = dto.Week,
                TaskIndex = dto.TaskIndex,
                Completed = true,
                CompletedAt = DateTime.UtcNow,
            });
        }
        else if (!existingProgress.Completed)
        {
            existingProgress.Completed = true;
            existingProgress.CompletedAt = DateTime.UtcNow;
        }

        await _db.SaveChangesAsync(ct);

        _logger.LogInformation("[PrepPlan] dayQuiz attempt recorded id={Id} w={Week} d={Day} score={Score}/{Total}",
            roadmapId, dto.Week, dto.TaskIndex + 1, score, total);

        return new
        {
            attempt = nextAttempts[0],
            quizAttempts = nextAttempts,
            completed = true,
        };
    }

    public async Task DeletePrepPlan(string roadmapId, string userId, CancellationToken ct = default)
    {
        var roadmap = await _db.PrepRoadmaps.FirstOrDefaultAsync(r => r.Id == roadmapId, ct)
            ?? throw new NotFoundException("Prep plan not found");
        if (roadmap.UserId != userId) throw new ForbiddenException();

        await using var tx = await _db.Database.BeginTransactionAsync(ct);
        await _db.PrepRoadmapProgresses.Where(p => p.RoadmapId == roadmapId).ExecuteDeleteAsync(ct);
        await _db.ChatSessions
            .Where(c => c.RoadmapId == roadmapId && c.UserId == userId)
            .ExecuteUpdateAsync(s => s.SetProperty(c => c.RoadmapId, (string?)null), ct);
        _db.PrepRoadmaps.Remove(roadmap);
        await _db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        _logger.LogInformation("[PrepPlan] deleted id={Id} userId={UserId}", roadmapId, userId);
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
