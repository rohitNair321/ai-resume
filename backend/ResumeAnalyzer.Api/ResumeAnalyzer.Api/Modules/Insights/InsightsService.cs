using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.Insights;

/// <summary>
/// Phase 12.1 — Readiness dashboard. Aggregates score trends over time from data
/// already stored by the pipeline (ChatSession.MatchScore), mock interviews
/// (InterviewSession.AvgScore), and gap analyses (GapAnalysis.ReadinessScore).
/// Read-only; no new tables.
/// </summary>
public class InsightsService
{
    private readonly AppDbContext _db;

    public InsightsService(AppDbContext db) => _db = db;

    public async Task<object> GetDashboard(string userId)
    {
        // ── Match-score trend (chronological) from analysis sessions ─────────────
        var matchRows = await _db.ChatSessions.AsNoTracking()
            .Where(c => c.UserId == userId && c.MatchScore != null)
            .OrderBy(c => c.CreatedAt)
            .Select(c => new { c.CreatedAt, Score = c.MatchScore!.Value })
            .ToListAsync();

        // ── Readiness trend from gap analyses ────────────────────────────────────
        var gapRows = await _db.GapAnalyses.AsNoTracking()
            .Where(g => g.UserId == userId)
            .OrderBy(g => g.CreatedAt)
            .Select(g => new { g.CreatedAt, g.ReadinessScore, g.Blocking })
            .ToListAsync();

        // ── Mock-interview trend (completed sessions only) ───────────────────────
        var mockRows = await _db.InterviewSessions.AsNoTracking()
            .Where(s => s.UserId == userId && s.CompletedCount > 0)
            .OrderBy(s => s.CreatedAt)
            .Select(s => new { s.CreatedAt, s.AvgScore })
            .ToListAsync();

        // ── Gap-practice answers (spaced-repetition source + practice count) ─────
        var practicedCount = await _db.GapAnswers.AsNoTracking()
            .CountAsync(a => a.UserId == userId);
        var avgAnswerScore = practicedCount > 0
            ? await _db.GapAnswers.AsNoTracking().Where(a => a.UserId == userId).AverageAsync(a => a.Score)
            : 0;

        // ── Readiness headline: latest score + delta vs previous ─────────────────
        int readinessCurrent = 0, readinessPrev = 0;
        if (gapRows.Count > 0) readinessCurrent = (int)Math.Round(gapRows[^1].ReadinessScore);
        if (gapRows.Count > 1) readinessPrev = (int)Math.Round(gapRows[^2].ReadinessScore);
        var readinessDelta = gapRows.Count > 1 ? readinessCurrent - readinessPrev : 0;

        // ── Top recurring skill gaps (aggregate blocking skills across analyses) ──
        var gapCounts = new Dictionary<string, (int count, string priority)>(StringComparer.OrdinalIgnoreCase);
        var priorityRank = new Dictionary<string, int> { ["critical"] = 3, ["high"] = 2, ["medium"] = 1 };
        foreach (var g in gapRows)
        {
            if (g.Blocking is not JsonArray arr) continue;
            foreach (var b in arr)
            {
                var skill = b?["skill"]?.ToString();
                if (string.IsNullOrWhiteSpace(skill)) continue;
                var priority = b?["priority"]?.ToString() ?? "medium";
                if (gapCounts.TryGetValue(skill, out var existing))
                {
                    // keep the highest priority seen for this skill
                    var keep = priorityRank.GetValueOrDefault(existing.priority, 0)
                               >= priorityRank.GetValueOrDefault(priority, 0)
                        ? existing.priority : priority;
                    gapCounts[skill] = (existing.count + 1, keep);
                }
                else gapCounts[skill] = (1, priority);
            }
        }
        var topGaps = gapCounts
            .OrderByDescending(kv => priorityRank.GetValueOrDefault(kv.Value.priority, 0))
            .ThenByDescending(kv => kv.Value.count)
            .Take(8)
            .Select(kv => new { skill = kv.Key, count = kv.Value.count, priority = kv.Value.priority })
            .ToList();

        return new
        {
            readiness = new
            {
                current = readinessCurrent,
                delta = readinessDelta,
                analyses = gapRows.Count,
            },
            stats = new
            {
                totalAnalyses = matchRows.Count,
                totalMocks = mockRows.Count,
                avgMatchScore = matchRows.Count > 0 ? (int)Math.Round(matchRows.Average(m => m.Score)) : 0,
                bestMatchScore = matchRows.Count > 0 ? (int)Math.Round(matchRows.Max(m => m.Score)) : 0,
                questionsPracticed = practicedCount,
                avgAnswerScore = Math.Round(avgAnswerScore, 1),
            },
            trends = new
            {
                matchScore = matchRows.TakeLast(20)
                    .Select(m => new { date = m.CreatedAt, value = Math.Round(m.Score, 1) }),
                readiness = gapRows.TakeLast(20)
                    .Select(g => new { date = g.CreatedAt, value = Math.Round(g.ReadinessScore, 1) }),
                mockScore = mockRows.TakeLast(20)
                    .Select(s => new { date = s.CreatedAt, value = Math.Round(s.AvgScore, 1) }),
            },
            topGaps,
        };
    }
}
