using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Core;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.Interview;

/// <summary>
/// Phase 12.4 — Spaced repetition. Resurfaces questions the user previously answered
/// below the mastery threshold (score &lt; 6), once they've had N days to forget/relearn.
/// Sources: gap-practice answers, mock-interview answers, and prior review re-attempts.
/// A question is "due" when its MOST RECENT attempt scored &lt; 6 and is older than N days.
/// </summary>
public class ReviewService
{
    private const double MasteryThreshold = 6.0;   // score at/above this = mastered
    private const int DefaultDays = 3;

    private readonly AppDbContext _db;
    private readonly AiService _ai;
    private readonly ILogger<ReviewService> _logger;

    public ReviewService(AppDbContext db, AiService ai, ILogger<ReviewService> logger)
    {
        _db = db;
        _ai = ai;
        _logger = logger;
    }

    private sealed class Attempt
    {
        public string Question = "";
        public string? Skill;
        public double Score;
        public DateTime At;
        public string? Feedback;
        public string Source = "";
    }

    /// <summary>Latest attempt per question, filtering to those that are due for review.</summary>
    public async Task<object> GetReviewQueue(string userId, int days)
    {
        if (days < 0) days = DefaultDays;
        var cutoff = DateTime.UtcNow.AddDays(-days);

        var attempts = new List<Attempt>();

        // 1) Gap-practice answers
        var gapAnswers = await _db.GapAnswers.AsNoTracking()
            .Where(a => a.UserId == userId)
            .Select(a => new { a.Question, a.Skill, a.Score, a.CreatedAt, a.Feedback })
            .ToListAsync();
        foreach (var a in gapAnswers)
            attempts.Add(new Attempt { Question = a.Question, Skill = a.Skill, Score = a.Score, At = a.CreatedAt, Feedback = a.Feedback, Source = "gap" });

        // 2) Mock-interview answers (stored as a jsonb array on each session)
        var sessions = await _db.InterviewSessions.AsNoTracking()
            .Where(s => s.UserId == userId && s.CompletedCount > 0)
            .Select(s => new { s.Answers, s.CreatedAt, s.Mode })
            .ToListAsync();
        foreach (var s in sessions)
        {
            if (s.Answers is not JsonArray arr) continue;
            foreach (var ans in arr)
            {
                var q = ans?["question"]?.ToString();
                if (string.IsNullOrWhiteSpace(q)) continue;
                attempts.Add(new Attempt
                {
                    Question = q,
                    Skill = s.Mode,
                    Score = JsonUtil.Num(ans, "score"),
                    At = s.CreatedAt,
                    Feedback = ans?["feedback"]?.ToString(),
                    Source = "mock",
                });
            }
        }

        // 3) Prior review re-attempts
        var reviews = await _db.ReviewAttempts.AsNoTracking()
            .Where(r => r.UserId == userId)
            .Select(r => new { r.Question, r.Skill, r.Score, r.CreatedAt, r.Feedback })
            .ToListAsync();
        foreach (var r in reviews)
            attempts.Add(new Attempt { Question = r.Question, Skill = r.Skill, Score = r.Score, At = r.CreatedAt, Feedback = r.Feedback, Source = "review" });

        // Group by normalized question text → keep only the most recent attempt.
        var latestPerQuestion = attempts
            .GroupBy(a => Normalize(a.Question))
            .Select(g => g.OrderByDescending(a => a.At).First())
            .ToList();

        // Due = last attempt below mastery AND older than the spacing window.
        var due = latestPerQuestion
            .Where(a => a.Score < MasteryThreshold && a.At <= cutoff)
            .OrderBy(a => a.Score)          // weakest first
            .ThenBy(a => a.At)              // oldest first
            .Take(30)
            .Select(a => new
            {
                question = a.Question,
                skill = a.Skill,
                lastScore = Math.Round(a.Score, 1),
                lastAttemptedAt = a.At,
                daysAgo = (int)Math.Floor((DateTime.UtcNow - a.At).TotalDays),
                lastFeedback = a.Feedback,
                source = a.Source,
            })
            .ToList();

        // How many weak questions exist but aren't due yet (still inside the window).
        var upcoming = latestPerQuestion.Count(a => a.Score < MasteryThreshold && a.At > cutoff);

        return new
        {
            days,
            threshold = MasteryThreshold,
            dueCount = due.Count,
            upcomingCount = upcoming,
            items = due,
        };
    }

    /// <summary>Score a re-attempt and persist it so the question can leave the queue.</summary>
    public async Task<object> SubmitReviewAttempt(string userId, string question, string? skill, string answer)
    {
        var prompt = $@"You are a technical interview coach re-evaluating a candidate's answer to a question they previously struggled with.

## Context
Question: {question}
Candidate's answer: {answer}

## Task
Score the answer honestly and give short, encouraging coaching feedback.

## Scoring rubric
- 9–10: Covers all key concepts with depth and a practical example
- 7–8:  Covers main concepts; minor gaps
- 5–6:  Understands basics but misses important details
- 3–4:  Partial understanding; significant gaps
- 0–2:  Incorrect, irrelevant, or trivially short

## Format
Return ONLY this JSON (no markdown fences):
{{
  ""score"": <integer 0-10>,
  ""feedback"": ""<2 sentences: what improved / what's still missing>"",
  ""improvedAnswer"": ""<model answer in 2–4 sentences>""
}}";

        double score = 0;
        var feedback = "Unable to evaluate — please try again.";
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
            _logger.LogWarning("[Review] evaluation failed: {Msg}", ex.Message);
        }

        var attempt = new ReviewAttempt
        {
            UserId = userId,
            Question = question.Length > 2000 ? question[..2000] : question,
            Skill = skill,
            Answer = answer.Length > 5000 ? answer[..5000] : answer,
            Score = score,
            Feedback = feedback,
        };
        _db.ReviewAttempts.Add(attempt);
        await _db.SaveChangesAsync();

        return new
        {
            score,
            feedback,
            improvedAnswer,
            mastered = score >= MasteryThreshold,
        };
    }

    private static string Normalize(string q) => q.Trim().ToLowerInvariant();
}
