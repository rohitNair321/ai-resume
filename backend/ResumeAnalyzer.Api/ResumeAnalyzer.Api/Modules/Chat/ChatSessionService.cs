using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Core;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.Chat;

public class UpdateChatSessionDto
{
    public string? Title { get; set; }
    public string? JobDescription { get; set; }
    public string? ResumeId { get; set; }
    public double? MatchScore { get; set; }
    public string? MatchLevel { get; set; }
    public JsonNode? MatchedSkills { get; set; }
    public JsonNode? MissingSkills { get; set; }
    public JsonNode? Questions { get; set; }
    public string? Summary { get; set; }
    public JsonNode? Messages { get; set; }
    public string? RoadmapId { get; set; }
    public string? GapAnalysisId { get; set; }
}

/// <summary>Port of backend/src/modules/chat/chat-session.service.ts.</summary>
public class ChatSessionService
{
    private readonly AppDbContext _db;
    private readonly AiService _ai;
    private readonly ILogger<ChatSessionService> _logger;

    public ChatSessionService(AppDbContext db, AiService ai, ILogger<ChatSessionService> logger)
    {
        _db = db;
        _ai = ai;
        _logger = logger;
    }

    public async Task<ChatSession> CreateSession(string userId, string? title, string? jobDescription)
    {
        var session = new ChatSession
        {
            UserId = userId,
            Title = string.IsNullOrEmpty(title) ? "New Chat" : title,
            JobDescription = string.IsNullOrEmpty(jobDescription) ? null : jobDescription,
        };
        _db.ChatSessions.Add(session);
        await _db.SaveChangesAsync();

        _logger.LogInformation("[Chat] session created id={Id} userId={UserId}", session.Id, userId);
        return session;
    }

    public async Task<object> GetSessions(string userId)
    {
        return await _db.ChatSessions.AsNoTracking()
            .Where(c => c.UserId == userId)
            .OrderByDescending(c => c.CreatedAt)
            .Select(c => new
            {
                id = c.Id,
                title = c.Title,
                matchScore = c.MatchScore,
                matchLevel = c.MatchLevel,
                resumeId = c.ResumeId,
                roadmapId = c.RoadmapId,
                gapAnalysisId = c.GapAnalysisId,
                createdAt = c.CreatedAt,
                updatedAt = c.UpdatedAt,
            })
            .ToListAsync();
    }

    public async Task<ChatSession> GetSessionById(string sessionId, string userId)
    {
        var session = await _db.ChatSessions.AsNoTracking().FirstOrDefaultAsync(c => c.Id == sessionId);
        if (session == null || session.UserId != userId) throw new NotFoundException("Session not found");
        return session;
    }

    public async Task<ChatSession> UpdateSession(string sessionId, string userId, UpdateChatSessionDto data)
    {
        var session = await _db.ChatSessions.FirstOrDefaultAsync(c => c.Id == sessionId);
        if (session == null || session.UserId != userId) throw new NotFoundException("Session not found");

        if (!string.IsNullOrEmpty(data.Title)) session.Title = data.Title;
        if (!string.IsNullOrEmpty(data.JobDescription)) session.JobDescription = data.JobDescription;
        if (!string.IsNullOrEmpty(data.ResumeId))
        {
            if (!await _db.Resumes.AnyAsync(r => r.Id == data.ResumeId && r.UserId == userId))
                throw new ForbiddenException("Resume not found or access denied");
            session.ResumeId = data.ResumeId;
        }
        if (data.MatchScore != null) session.MatchScore = data.MatchScore;
        if (!string.IsNullOrEmpty(data.MatchLevel)) session.MatchLevel = data.MatchLevel;
        if (data.MatchedSkills != null) session.MatchedSkills = data.MatchedSkills.DeepClone();
        if (data.MissingSkills != null) session.MissingSkills = data.MissingSkills.DeepClone();
        if (data.Questions != null) session.Questions = data.Questions.DeepClone();
        if (!string.IsNullOrEmpty(data.Summary)) session.Summary = data.Summary;
        if (data.Messages != null) session.Messages = data.Messages.DeepClone();
        if (!string.IsNullOrEmpty(data.RoadmapId))
        {
            if (!await _db.PrepRoadmaps.AnyAsync(r => r.Id == data.RoadmapId && r.UserId == userId))
                throw new ForbiddenException("Roadmap not found or access denied");
            session.RoadmapId = data.RoadmapId;
        }
        if (!string.IsNullOrEmpty(data.GapAnalysisId))
        {
            var gap = await _db.GapAnalyses.AsNoTracking().FirstOrDefaultAsync(g => g.Id == data.GapAnalysisId);
            var ownsGap = gap != null && (
                gap.UserId == userId ||
                (gap.UserId == null && !string.IsNullOrEmpty(gap.ResumeId) &&
                 await _db.Resumes.AsNoTracking().AnyAsync(r => r.Id == gap.ResumeId && r.UserId == userId)));
            if (!ownsGap)
                throw new ForbiddenException("Gap analysis not found or access denied");
            session.GapAnalysisId = data.GapAnalysisId;
        }

        await _db.SaveChangesAsync();
        return session;
    }

    public async Task DeleteSession(string sessionId, string userId)
    {
        var session = await _db.ChatSessions.FirstOrDefaultAsync(c => c.Id == sessionId);
        if (session == null || session.UserId != userId) throw new NotFoundException("Session not found");

        var resumeId = session.ResumeId;
        var gapAnalysisId = session.GapAnalysisId;

        await using var tx = await _db.Database.BeginTransactionAsync();

        // 1. Delete the chat session itself
        _db.ChatSessions.Remove(session);
        await _db.SaveChangesAsync();

        // 2. Cascade-delete linked gap analysis (+ practice sessions & answers) if unreferenced
        if (!string.IsNullOrWhiteSpace(gapAnalysisId))
        {
            var gapStillUsed = await _db.ChatSessions.AnyAsync(c => c.GapAnalysisId == gapAnalysisId);
            if (!gapStillUsed)
            {
                var practiceIds = await _db.GapPracticeSessions
                    .Where(p => p.GapAnalysisId == gapAnalysisId)
                    .Select(p => p.Id)
                    .ToListAsync();
                if (practiceIds.Count > 0)
                {
                    await _db.GapAnswers.Where(a => practiceIds.Contains(a.PracticeSessionId)).ExecuteDeleteAsync();
                    await _db.GapPracticeSessions.Where(p => practiceIds.Contains(p.Id)).ExecuteDeleteAsync();
                }
                await _db.GapAnalyses.Where(g => g.Id == gapAnalysisId && (g.UserId == userId || g.UserId == null)).ExecuteDeleteAsync();
            }
        }

        // 3. Cascade-delete the uploaded resume and its dependent records if no other
        //    analysis, mock interview, or prep roadmap still references it.
        if (!string.IsNullOrWhiteSpace(resumeId))
        {
            var resumeStillUsed =
                await _db.ChatSessions.AnyAsync(c => c.ResumeId == resumeId) ||
                await _db.InterviewSessions.AnyAsync(i => i.ResumeId == resumeId && i.UserId == userId) ||
                await _db.PrepRoadmaps.AnyAsync(p => p.ResumeId == resumeId && p.UserId == userId);

            if (!resumeStillUsed)
            {
                var extraGapIds = await _db.GapAnalyses
                    .Where(g => g.ResumeId == resumeId && (g.UserId == userId || g.UserId == null))
                    .Select(g => g.Id)
                    .ToListAsync();
                if (extraGapIds.Count > 0)
                {
                    var extraPracticeIds = await _db.GapPracticeSessions
                        .Where(p => extraGapIds.Contains(p.GapAnalysisId))
                        .Select(p => p.Id)
                        .ToListAsync();
                    if (extraPracticeIds.Count > 0)
                    {
                        await _db.GapAnswers.Where(a => extraPracticeIds.Contains(a.PracticeSessionId)).ExecuteDeleteAsync();
                        await _db.GapPracticeSessions.Where(p => extraPracticeIds.Contains(p.Id)).ExecuteDeleteAsync();
                    }
                    await _db.GapAnalyses.Where(g => extraGapIds.Contains(g.Id)).ExecuteDeleteAsync();
                }

                await _db.PipelineSessions.Where(p => p.ResumeId == resumeId && (p.UserId == userId || p.UserId == null)).ExecuteDeleteAsync();
                await _db.QuestionSets.Where(q => q.ResumeId == resumeId).ExecuteDeleteAsync();
                await _db.JobEvaluations.Where(j => j.ResumeId == resumeId).ExecuteDeleteAsync();
                await _db.Resumes.Where(r => r.Id == resumeId && r.UserId == userId).ExecuteDeleteAsync();
            }
        }

        await tx.CommitAsync();
        _logger.LogInformation("[Chat] Deleted session={SessionId} (cascade resume={ResumeId})", sessionId, resumeId ?? "none");
    }

    // ── Chat with AI about resume analysis ────────────────────────────────────

    public async Task<string> ChatWithAi(string? sessionId, string? userId, string message)
    {
        var contextBlock = "";

        if (sessionId != null && userId != null)
        {
            try
            {
                var session = await _db.ChatSessions.AsNoTracking()
                    .FirstOrDefaultAsync(c => c.Id == sessionId && c.UserId == userId);

                if (session != null)
                {
                    var matchedSkills = JsonUtil.StringList(session.MatchedSkills);
                    var missingSkills = JsonUtil.StringList(session.MissingSkills);

                    contextBlock = $@"Resume Analysis Context:
- Job Match Score: {(session.MatchScore != null ? session.MatchScore.ToString() : "N/A")}%
- Matched Skills: {(matchedSkills.Count > 0 ? string.Join(", ", matchedSkills) : "None recorded")}
- Missing / Gap Skills: {(missingSkills.Count > 0 ? string.Join(", ", missingSkills) : "None recorded")}
- AI Summary: {session.Summary ?? "Not available"}
- Session Title: {session.Title}".Trim();
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning("[Chat] Could not fetch session context: {Msg}", ex.Message);
            }
        }

        var prompt = $@"You are PrepAI, a friendly and expert AI career coach.
{(contextBlock.Length > 0 ? $"\n{contextBlock}\n" : "")}
The user is asking: ""{message}""

Respond as a helpful career coach in 2-4 concise sentences. Be specific, encouraging, and actionable.
Do NOT mention that you are a language model or AI — just answer naturally as a career assistant.";

        _logger.LogInformation("[Chat] AI chat for sessionId={SessionId}, userId={UserId}", sessionId, userId);
        return await _ai.GenerateText(AiModels.Parser, prompt);
    }
}
