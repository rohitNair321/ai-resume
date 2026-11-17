using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.Admin;

/// <summary>
/// Port of backend/src/modules/admin/admin.service.ts.
/// passwordHash is never projected into any admin response.
/// </summary>
public class AdminService
{
    private readonly AppDbContext _db;

    public AdminService(AppDbContext db) => _db = db;

    // ── User list ─────────────────────────────────────────────────────────────

    public async Task<object> GetUsers(int page = 1, int limit = 50, string? search = null)
    {
        var query = _db.Users.AsNoTracking();
        if (!string.IsNullOrEmpty(search))
        {
            query = query.Where(u =>
                u.Email.Contains(search) ||
                (u.Name != null && u.Name.Contains(search)) ||
                (u.DisplayName != null && u.DisplayName.Contains(search)));
        }

        var total = await query.CountAsync();
        var users = await query
            .OrderByDescending(u => u.CreatedAt)
            .Skip((page - 1) * limit)
            .Take(limit)
            .Select(u => new
            {
                u.Id, u.Email, u.Name, u.DisplayName, u.AvatarUrl,
                u.Role, u.Provider, u.IsVerified, u.CreatedAt,
            })
            .ToListAsync();

        var userIds = users.Select(u => u.Id).ToList();

        var resumeCounts = await CountBy(_db.Resumes.Where(r => r.UserId != null && userIds.Contains(r.UserId!))
            .Select(r => r.UserId!));
        var questionCounts = await QuestionCountsByUser(userIds);
        var interviewCounts = await CountBy(_db.InterviewSessions.Where(s => s.UserId != null && userIds.Contains(s.UserId!))
            .Select(s => s.UserId!));
        var roadmapCounts = await CountBy(_db.PrepRoadmaps.Where(r => r.UserId != null && userIds.Contains(r.UserId!))
            .Select(r => r.UserId!));
        var chatCounts = await CountBy(_db.ChatSessions.Where(c => userIds.Contains(c.UserId))
            .Select(c => c.UserId));

        var lastActive = await _db.ChatSessions.AsNoTracking()
            .Where(c => userIds.Contains(c.UserId))
            .GroupBy(c => c.UserId)
            .Select(g => new { UserId = g.Key, Last = g.Max(c => c.UpdatedAt) })
            .ToDictionaryAsync(x => x.UserId, x => x.Last);

        return new
        {
            total,
            data = users.Select(u =>
            {
                var resumeCount = resumeCounts.GetValueOrDefault(u.Id);
                var qCount = questionCounts.GetValueOrDefault(u.Id);
                var mockCount = interviewCounts.GetValueOrDefault(u.Id);
                var roadmapCount = roadmapCounts.GetValueOrDefault(u.Id);
                var chatCount = chatCounts.GetValueOrDefault(u.Id);

                return new
                {
                    id = u.Id,
                    email = u.Email,
                    name = u.Name,
                    displayName = u.DisplayName,
                    avatarUrl = u.AvatarUrl,
                    role = u.Role,
                    provider = u.Provider,
                    isVerified = u.IsVerified,
                    createdAt = u.CreatedAt,
                    lastActiveAt = lastActive.TryGetValue(u.Id, out var last) ? last : (DateTime?)null,

                    hasUploadedResume = resumeCount > 0,
                    resumeCount,
                    hasAttemptedQuestion = qCount > 0,
                    questionAttempts = qCount,
                    hasMockInterview = mockCount > 0,
                    mockInterviewCount = mockCount,
                    hasPrepRoadmap = roadmapCount > 0,
                    chatSessionCount = chatCount,

                    engagementScore = CalcEngagement(resumeCount, qCount, mockCount, roadmapCount, chatCount),
                };
            }).ToList(),
        };
    }

    // ── Single user detail ────────────────────────────────────────────────────

    public async Task<object> GetUserDetail(string userId)
    {
        var user = await _db.Users.AsNoTracking()
            .Where(u => u.Id == userId)
            .Select(u => new
            {
                u.Id, u.Email, u.Name, u.DisplayName, u.AvatarUrl,
                u.Role, u.Provider, u.IsVerified, u.CreatedAt, u.Plan,
            })
            .FirstOrDefaultAsync();

        if (user == null) throw new NotFoundException("User not found");

        var resumeCount = await _db.Resumes.CountAsync(r => r.UserId == userId);
        var resumeIds = await _db.Resumes.Where(r => r.UserId == userId).Select(r => r.Id).ToListAsync();
        var qCount = await _db.QuestionSets.CountAsync(q => q.ResumeId != null && resumeIds.Contains(q.ResumeId));
        var mockCount = await _db.InterviewSessions.CountAsync(s => s.UserId == userId);
        var roadmapCount = await _db.PrepRoadmaps.CountAsync(r => r.UserId == userId);
        var chatCount = await _db.ChatSessions.CountAsync(c => c.UserId == userId);
        // Newer feature usage (Phases 12–15)
        var gapPracticeCount = await _db.GapAnswers.CountAsync(a => a.UserId == userId);
        var reviewCount = await _db.ReviewAttempts.CountAsync(r => r.UserId == userId);
        var jobTrackerCount = await _db.JobTrackers.CountAsync(t => t.UserId == userId);
        var appliedCount = await _db.JobTrackers.CountAsync(t => t.UserId == userId && t.Status != "Saved");
        var feedbackCount = await _db.Feedbacks.CountAsync(f => f.UserId == userId);

        // Which sections has this user actually engaged with?
        var sectionsUsed = new List<string>();
        if (resumeCount > 0) sectionsUsed.Add("Resume Analysis");
        if (mockCount > 0) sectionsUsed.Add("Mock Interview");
        if (gapPracticeCount > 0) sectionsUsed.Add("Gap Practice");
        if (reviewCount > 0) sectionsUsed.Add("Review Queue");
        if (roadmapCount > 0) sectionsUsed.Add("Prep Roadmap");
        if (jobTrackerCount > 0) sectionsUsed.Add("Job Tracker");
        if (feedbackCount > 0) sectionsUsed.Add("Feedback");

        var recentSessions = await _db.ChatSessions.AsNoTracking()
            .Where(c => c.UserId == userId)
            .OrderByDescending(c => c.CreatedAt)
            .Take(5)
            .Select(c => new { title = c.Title, matchScore = c.MatchScore, createdAt = c.CreatedAt })
            .ToListAsync();

        var lastSession = await _db.ChatSessions.AsNoTracking()
            .Where(c => c.UserId == userId)
            .OrderByDescending(c => c.UpdatedAt)
            .Select(c => (DateTime?)c.UpdatedAt)
            .FirstOrDefaultAsync();

        return new
        {
            id = user.Id,
            email = user.Email,
            name = user.Name,
            displayName = user.DisplayName,
            avatarUrl = user.AvatarUrl,
            role = user.Role,
            plan = user.Plan,
            provider = user.Provider,
            isVerified = user.IsVerified,
            createdAt = user.CreatedAt,
            lastActiveAt = lastSession,

            hasUploadedResume = resumeCount > 0,
            resumeCount,
            hasAttemptedQuestion = qCount > 0,
            questionAttempts = qCount,
            hasMockInterview = mockCount > 0,
            mockInterviewCount = mockCount,
            hasPrepRoadmap = roadmapCount > 0,
            chatSessionCount = chatCount,
            gapPracticeCount,
            reviewCount,
            jobTrackerCount,
            appliedCount,
            feedbackCount,
            sectionsUsed,
            engagementScore = CalcEngagement(resumeCount, qCount, mockCount, roadmapCount, chatCount),

            recentSessions,
        };
    }

    // ── Platform stats ────────────────────────────────────────────────────────

    public async Task<object> GetStats()
    {
        var now = DateTime.UtcNow;
        var week7 = now.AddDays(-7);
        var month30 = now.AddDays(-30);

        var totalUsers = await _db.Users.CountAsync();
        var activeWeek = await _db.ChatSessions.Where(c => c.UpdatedAt >= week7)
            .Select(c => c.UserId).Distinct().CountAsync();
        var activeMonth = await _db.ChatSessions.Where(c => c.UpdatedAt >= month30)
            .Select(c => c.UserId).Distinct().CountAsync();
        var totalResumes = await _db.Resumes.CountAsync();
        var totalQuestions = await _db.QuestionSets.CountAsync();

        var usersWithResume = await _db.Resumes.Where(r => r.UserId != null)
            .Select(r => r.UserId).Distinct().CountAsync();
        var usersWithSession = await _db.ChatSessions.Select(c => c.UserId).Distinct().CountAsync();
        var usersWithQuestion = await _db.QuestionSets.Select(q => q.ResumeId).Distinct().CountAsync();
        var usersWithMock = await _db.InterviewSessions.Select(s => s.UserId).Distinct().CountAsync();
        var usersWithRoadmap = await _db.PrepRoadmaps.Select(r => r.UserId).Distinct().CountAsync();

        // Plan mix + conversion (Phase 15.3). Counts are real even before Razorpay (admin grants);
        // revenue ($) is stubbed until Razorpay/subscription data lands.
        var planCounts = await _db.Users.GroupBy(u => u.Plan)
            .Select(g => new { plan = g.Key, count = g.Count() }).ToListAsync();
        int PlanCount(string p) => planCounts.FirstOrDefault(x => x.plan == p)?.count ?? 0;
        var pro = PlanCount("pro");
        var premium = PlanCount("premium");
        var paid = pro + premium;
        var activeSubs = await _db.Subscriptions.CountAsync(s => s.Status == "active");

        // Daily signups — last 30 days
        var signupDates = await _db.Users.Where(u => u.CreatedAt >= month30)
            .Select(u => u.CreatedAt).ToListAsync();
        var dailySignups = GroupByDay(signupDates, month30);

        // Daily DISTINCT active users — last 30 days (by chat session updatedAt)
        var activityRows = await _db.ChatSessions.Where(c => c.UpdatedAt >= month30)
            .Select(c => new { c.UpdatedAt, c.UserId }).ToListAsync();
        var dailyActiveUsers = GroupByDayDistinct(
            activityRows.Select(r => (r.UpdatedAt, r.UserId)).ToList(), month30);

        return new
        {
            totalUsers,
            activeThisWeek = activeWeek,
            activeThisMonth = activeMonth,
            totalResumes,
            totalQuestionAttempts = totalQuestions,

            funnelSteps = new object[]
            {
                new { label = "Signed up", count = totalUsers },
                new { label = "Uploaded a resume", count = usersWithResume },
                new { label = "Ran analysis", count = usersWithSession },
                new { label = "Practised questions", count = usersWithQuestion },
                new { label = "Did mock interview", count = usersWithMock },
                new { label = "Built prep roadmap", count = usersWithRoadmap },
            },

            dailySignups,
            dailyActiveUsers,

            // Conversion + revenue (Phase 15.3)
            plans = new { free = PlanCount("free"), pro, premium },
            paidUsers = paid,
            paidConversionRate = totalUsers > 0 ? Math.Round((double)paid / totalUsers, 4) : 0,
            activeSubscriptions = activeSubs,
            revenue = new
            {
                // Filled in once Razorpay (11.3, the pinned final task) writes subscription/payment rows.
                mrr = (decimal?)null,
                currency = "INR",
                pending = true,
                note = "Awaiting Razorpay integration (Phase 11.3)",
            },
        };
    }

    // ── Feedback (Phase 15.3) ─────────────────────────────────────────────────

    public async Task<object> GetFeedback(int page = 1, int limit = 50)
    {
        if (page < 1) page = 1;
        if (limit is < 1 or > 200) limit = 50;

        var total = await _db.Feedbacks.CountAsync();

        // Left-join to surface the submitter's email/name where the feedback links to a user.
        var rows = await (
            from f in _db.Feedbacks.AsNoTracking().OrderByDescending(f => f.CreatedAt)
            join u in _db.Users.AsNoTracking() on f.UserId equals u.Id into gj
            from u in gj.DefaultIfEmpty()
            select new
            {
                f.Id, f.Rating, f.Features, f.Suggestions, f.Recommend, f.Page, f.Status, f.CreatedAt,
                email = f.Email ?? (u != null ? u.Email : null),
                name = u != null ? (u.DisplayName ?? u.Name) : null,
                userId = f.UserId,
            })
            .Skip((page - 1) * limit).Take(limit)
            .ToListAsync();

        // Lightweight summary for the admin header.
        var all = await _db.Feedbacks.AsNoTracking().Select(f => new { f.Rating, f.Recommend }).ToListAsync();
        var rated = all.Where(f => f.Rating > 0).ToList();
        var promoters = all.Count(f => f.Recommend == "yes");
        var detractors = all.Count(f => f.Recommend == "no");

        return new
        {
            data = rows,
            total,
            page,
            limit,
            summary = new
            {
                count = all.Count,
                avgRating = rated.Count > 0 ? Math.Round(rated.Average(f => f.Rating), 2) : 0,
                promoters,
                detractors,
                newCount = await _db.Feedbacks.CountAsync(f => f.Status == "new"),
            },
        };
    }

    public async Task<object> UpdateFeedbackStatus(string id, string status)
    {
        var allowed = new[] { "new", "reviewed", "resolved" };
        if (!allowed.Contains(status)) throw new ForbiddenException($"Invalid status: {status}");
        var fb = await _db.Feedbacks.FirstOrDefaultAsync(f => f.Id == id);
        if (fb == null) throw new NotFoundException("Feedback not found");
        fb.Status = status;
        await _db.SaveChangesAsync();
        return new { fb.Id, fb.Status };
    }

    // ── Role management ───────────────────────────────────────────────────────

    public async Task<object> UpdateUserRole(string targetUserId, string newRole, string adminUserId)
    {
        if (targetUserId == adminUserId)
            throw new ForbiddenException("Cannot change your own role");

        var allowed = new[] { "USER", "SUPER_ADMIN", "BANNED" };
        if (!allowed.Contains(newRole))
            throw new ForbiddenException($"Invalid role: {newRole}");

        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == targetUserId);
        if (user == null) throw new NotFoundException("User not found");

        user.Role = newRole;
        await _db.SaveChangesAsync();

        return new { id = user.Id, role = user.Role };
    }

    // ── Plan management (grant a plan without going through Razorpay — for testing/comp) ─

    public async Task<object> UpdateUserPlan(string targetUserId, string newPlan)
    {
        if (!Config.Plans.IsValid(newPlan))
            throw new ForbiddenException($"Invalid plan: {newPlan}");

        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == targetUserId);
        if (user == null) throw new NotFoundException("User not found");

        user.Plan = newPlan;
        await _db.SaveChangesAsync();
        return new { id = user.Id, plan = user.Plan };
    }

    // ── Private helpers ───────────────────────────────────────────────────────

    private static int CalcEngagement(int resumeCount, int qCount, int mockCount, int roadmapCount, int chatCount)
        => Math.Min(100,
            (resumeCount > 0 ? 20 : 0) +
            (qCount > 0 ? 20 : 0) +
            (mockCount > 0 ? 20 : 0) +
            (roadmapCount > 0 ? 20 : 0) +
            Math.Min(chatCount * 4, 20));

    private static async Task<Dictionary<string, int>> CountBy(IQueryable<string> userIdQuery)
    {
        return await userIdQuery
            .GroupBy(id => id)
            .Select(g => new { UserId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.UserId, x => x.Count);
    }

    /// <summary>QuestionSets join Resume to map counts back to user ids.</summary>
    private async Task<Dictionary<string, int>> QuestionCountsByUser(List<string> userIds)
    {
        var rows = await _db.QuestionSets
            .Where(q => q.ResumeId != null)
            .Join(_db.Resumes.Where(r => r.UserId != null && userIds.Contains(r.UserId!)),
                q => q.ResumeId, r => r.Id,
                (q, r) => r.UserId!)
            .GroupBy(uid => uid)
            .Select(g => new { UserId = g.Key, Count = g.Count() })
            .ToListAsync();
        return rows.ToDictionary(x => x.UserId, x => x.Count);
    }

    private static List<object> GroupByDay(List<DateTime> dates, DateTime since)
    {
        var counts = new SortedDictionary<string, int>();
        for (var i = 0; i < 30; i++)
        {
            counts[since.AddDays(i).ToString("yyyy-MM-dd")] = 0;
        }
        foreach (var date in dates)
        {
            var key = date.ToString("yyyy-MM-dd");
            counts[key] = counts.GetValueOrDefault(key) + 1;
        }
        return counts.Select(kv => (object)new { date = kv.Key, count = kv.Value }).ToList();
    }

    private static List<object> GroupByDayDistinct(List<(DateTime Date, string UserId)> rows, DateTime since)
    {
        var seen = new HashSet<string>();
        var counts = new SortedDictionary<string, int>();
        for (var i = 0; i < 30; i++)
        {
            counts[since.AddDays(i).ToString("yyyy-MM-dd")] = 0;
        }
        foreach (var (date, userId) in rows)
        {
            var day = date.ToString("yyyy-MM-dd");
            if (seen.Add($"{day}|{userId}"))
            {
                counts[day] = counts.GetValueOrDefault(day) + 1;
            }
        }
        return counts.Select(kv => (object)new { date = kv.Key, count = kv.Value }).ToList();
    }
}
