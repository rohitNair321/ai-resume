using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Data;
using ResumeAnalyzer.Api.Core.Email;
using System.Net;
using System.Security.Cryptography;

namespace ResumeAnalyzer.Api.Modules.Admin;

/// <summary>
/// Port of backend/src/modules/admin/admin.service.ts.
/// passwordHash is never projected into any admin response.
/// </summary>
public class AdminService
{
    private readonly AppDbContext _db;
    private readonly IEmailSender _emailSender;
    private readonly ILogger<AdminService> _logger;

    public AdminService(AppDbContext db, IEmailSender emailSender, ILogger<AdminService> logger)
    {
        _db = db;
        _emailSender = emailSender;
        _logger = logger;
    }

    // ── User list ─────────────────────────────────────────────────────────────

    public async Task<object> GetUsers(int page = 1, int limit = 50, string? search = null)
    {
        page = Math.Max(1, page);
        limit = Math.Clamp(limit, 1, 200);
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
                u.Role, u.Provider, u.IsVerified, u.CreatedAt, u.Plan, u.BillingBypass,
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

        var currentPeriod = DateTime.UtcNow.ToString("yyyy-MM");
        var analysisUsage = await _db.UsageRecords.AsNoTracking()
            .Where(u => userIds.Contains(u.UserId) && u.Metric == UsageMetrics.ResumeAnalysis && u.Period == currentPeriod)
            .ToDictionaryAsync(u => u.UserId, u => u.Count);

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
                    plan = u.Plan,
                    billingBypass = u.BillingBypass,
                    monthlyResumeUsage = analysisUsage.GetValueOrDefault(u.Id),
                    monthlyResumeLimit = PlanLimits.For(u.Plan).AnalysesPerMonth,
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
                u.Role, u.Provider, u.IsVerified, u.CreatedAt, u.Plan, u.BillingBypass,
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
        var feedbackUserId = Guid.Parse(userId);
        var feedbackCount = await _db.Feedbacks.CountAsync(f => f.UserId == feedbackUserId);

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
            billingBypass = user.BillingBypass,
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
        var activeSessions = await _db.ChatSessions.CountAsync(c => c.UpdatedAt >= week7);
        var activeMonth = await _db.ChatSessions.Where(c => c.UpdatedAt >= month30)
            .Select(c => c.UserId).Distinct().CountAsync();
        var totalResumes = await _db.Resumes.CountAsync();
        var totalQuestions = await _db.QuestionSets.CountAsync();
        var totalQuestionsGenerated = await _db.QuestionSets.SumAsync(q => (long?)q.ActualCount) ?? 0;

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
            activeSessions,
            totalResumes,
            totalQuestionAttempts = totalQuestions,
            totalQuestionsGenerated,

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

    public Task<object> GetFeedback(int page = 1, int limit = 50, CancellationToken cancellationToken = default)
    {
        if (page < 1) page = 1;
        if (limit is < 1 or > 200) limit = 50;
        return GetFeedbackResponse(page, limit, cancellationToken);
    }

    public Task<object> GetFeedbackRecords(CancellationToken cancellationToken = default)
        => GetFeedbackResponse(null, null, cancellationToken);

    private async Task<object> GetFeedbackResponse(int? page, int? limit, CancellationToken cancellationToken)
    {
        IQueryable<ResumeAnalyzer.Api.Data.Feedback> query = _db.Feedbacks.AsNoTracking()
            .OrderByDescending(f => f.CreatedAt);
        var total = await query.CountAsync(cancellationToken);
        if (page.HasValue && limit.HasValue)
            query = query.Skip((page.Value - 1) * limit.Value).Take(limit.Value);

        var feedbackRows = await query
            .Select(f => new
            {
                f.Id, f.UserId, f.Rating, f.Features, f.Suggestions, f.Recommend, f.Page, f.Status, f.CreatedAt,
                f.ParsingAccuracyRating, f.QuestionRelevanceRating, f.OverallSatisfaction,
                f.FrictionComments, f.TargetMissingFeatures, f.RepliedAt, f.RepliedBy, f.ReplyMessage, f.Email,
            })
            .ToListAsync(cancellationToken);

        var userIds = feedbackRows
            .Where(f => f.UserId.HasValue)
            .Select(f => f.UserId.GetValueOrDefault().ToString())
            .Distinct()
            .ToList();
        var users = await _db.Users.AsNoTracking()
            .Where(user => userIds.Contains(user.Id))
            .Select(user => new { user.Id, user.Email, user.DisplayName, user.Name })
            .ToDictionaryAsync(user => user.Id, cancellationToken);
        var rows = feedbackRows.Select(f =>
        {
            users.TryGetValue(f.UserId?.ToString() ?? "", out var user);
            return new
            {
                f.Id, f.Rating, f.Features, f.Suggestions, f.Recommend, f.Page, f.Status, f.CreatedAt,
                f.ParsingAccuracyRating, f.QuestionRelevanceRating, f.OverallSatisfaction,
                f.FrictionComments, f.TargetMissingFeatures, f.RepliedAt, f.RepliedBy, f.ReplyMessage,
                email = f.Email ?? user?.Email,
                name = user?.DisplayName ?? user?.Name,
                userId = f.UserId,
            };
        }).ToList();

        // Lightweight summary for the admin header.
        var all = await _db.Feedbacks.AsNoTracking()
            .Select(f => new { f.Rating, f.Recommend })
            .ToListAsync(cancellationToken);
        var rated = all.Where(f => f.Rating > 0).ToList();
        var promoters = all.Count(f => f.Recommend == "yes");
        var detractors = all.Count(f => f.Recommend == "no");

        return new
        {
            data = rows,
            total,
            page = page ?? 1,
            limit = limit ?? total,
            summary = new
            {
                count = all.Count,
                avgRating = rated.Count > 0 ? Math.Round(rated.Average(f => f.Rating), 2) : 0,
                promoters,
                detractors,
                newCount = await _db.Feedbacks.CountAsync(f => f.Status == "new", cancellationToken),
            },
        };
    }

    public async Task<object> GetFeedbackAnalytics(CancellationToken cancellationToken = default)
    {
        var now = DateTime.UtcNow;
        var since = now.Date.AddDays(-29);
        var records = await _db.Feedbacks.AsNoTracking()
            .Select(f => new
            {
                f.ParsingAccuracyRating,
                f.QuestionRelevanceRating,
                f.OverallSatisfaction,
                f.CreatedAt,
            })
            .ToListAsync(cancellationToken);

        static double Average(IEnumerable<int> ratings)
        {
            var values = ratings.Where(r => r is >= 1 and <= 5).ToList();
            return values.Count == 0 ? 0 : Math.Round(values.Average(), 2);
        }

        static Dictionary<int, int> Distribution(IEnumerable<int> ratings) =>
            Enumerable.Range(1, 5).ToDictionary(
                rating => rating,
                rating => ratings.Count(value => value == rating));

        var trend = Enumerable.Range(0, 30).Select(offset =>
        {
            var day = since.AddDays(offset);
            var dayRecords = records.Where(record => record.CreatedAt.Date == day).ToList();
            return new
            {
                date = day.ToString("yyyy-MM-dd"),
                count = dayRecords.Count,
                parsingAccuracy = Average(dayRecords.Select(record => record.ParsingAccuracyRating)),
                questionRelevance = Average(dayRecords.Select(record => record.QuestionRelevanceRating)),
                satisfaction = Average(dayRecords.Select(record => record.OverallSatisfaction)),
            };
        }).ToList();

        var parsingRatings = records.Select(record => record.ParsingAccuracyRating).ToList();
        var questionRatings = records.Select(record => record.QuestionRelevanceRating).ToList();
        var satisfactionRatings = records.Select(record => record.OverallSatisfaction).ToList();
        var distribution = Distribution(satisfactionRatings);

        return new
        {
            avgParsing = Average(parsingRatings),
            avgRelevance = Average(questionRatings),
            avgSatisfaction = Average(satisfactionRatings),
            totalCount = records.Count,
            distribution,
            totalReviews = records.Count,
            averageParsingAccuracy = Average(parsingRatings),
            averageQuestionRelevance = Average(questionRatings),
            averageSatisfaction = Average(satisfactionRatings),
            ratingDistributions = new
            {
                parsingAccuracy = Distribution(parsingRatings),
                questionRelevance = Distribution(questionRatings),
                satisfaction = Distribution(satisfactionRatings),
            },
            trend,
        };
    }

    public async Task<object> ReplyToFeedback(
        Guid id, string message, string adminName, CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(message))
            throw new BadRequestException("Message is required.");

        var feedback = await _db.Feedbacks.FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
        if (feedback == null) throw new NotFoundException("Feedback not found");

        var recipient = feedback.Email;
        if (string.IsNullOrWhiteSpace(recipient) && feedback.UserId != null)
        {
            var userId = feedback.UserId.Value.ToString();
            recipient = await _db.Users.AsNoTracking()
                .Where(user => user.Id == userId)
                .Select(user => user.Email)
                .FirstOrDefaultAsync();
        }
        if (string.IsNullOrWhiteSpace(recipient))
            throw new BadRequestException("This feedback record has no contact email address.");

        var cleanMessage = message.Trim();
        var safeMessage = WebUtility.HtmlEncode(cleanMessage).Replace("\r\n", "\n").Replace("\n", "<br>");
        var sent = await _emailSender.SendWithResultAsync(
            recipient,
            "A note from the PrepAI team",
            $"<p>Thank you for sharing feedback with PrepAI.</p><p>{safeMessage}</p><p>— The PrepAI team</p>",
            $"Thank you for sharing feedback with PrepAI.\n\n{cleanMessage}\n\n— The PrepAI team");

        if (!sent) throw new InvalidOperationException("The feedback response email could not be delivered.");

        feedback.RepliedAt = DateTimeOffset.UtcNow;
        feedback.RepliedBy = adminName;
        feedback.ReplyMessage = cleanMessage;
        feedback.Status = "resolved";
        await _db.SaveChangesAsync(cancellationToken);
        _logger.LogInformation(
            "[Admin] Dispached thank-you reply note to Feedback User {FeedbackUserId} - {Message}",
            feedback.UserId,
            cleanMessage.Replace("\r", " ").Replace("\n", " "));

        return new { id = feedback.Id, feedback.RepliedAt, feedback.RepliedBy, feedback.ReplyMessage, email = recipient };
    }

    public async Task<object> UpdateFeedbackStatus(
        string id, string status, CancellationToken cancellationToken = default)
    {
        var allowed = new[] { "new", "reviewed", "resolved" };
        if (!allowed.Contains(status)) throw new ForbiddenException($"Invalid status: {status}");
        if (!Guid.TryParse(id, out var feedbackId)) throw new NotFoundException("Feedback not found");
        var fb = await _db.Feedbacks.FirstOrDefaultAsync(f => f.Id == feedbackId, cancellationToken);
        if (fb == null) throw new NotFoundException("Feedback not found");
        fb.Status = status;
        await _db.SaveChangesAsync(cancellationToken);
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

        if (newRole == "BANNED")
            await _db.Sessions.Where(s => s.UserId == targetUserId).ExecuteDeleteAsync();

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

    public async Task<object> CreateUser(string name, string email, string role)
    {
        name = name.Trim();
        email = email.Trim();
        role = role.Trim().ToUpperInvariant();
        if (name.Length is < 2 or > 120) throw new BadRequestException("Name must be between 2 and 120 characters");
        if (!System.Net.Mail.MailAddress.TryCreate(email, out var parsedEmail) ||
            !parsedEmail.Address.Equals(email, StringComparison.OrdinalIgnoreCase))
            throw new BadRequestException("A valid email address is required");
        if (role is not ("USER" or "SUPER_ADMIN")) throw new BadRequestException("Role must be USER or SUPER_ADMIN");
        if (await _db.Users.AnyAsync(u => u.Email.ToLower() == email.ToLower()))
            throw new ConflictException("A user with that email already exists");

        var temporaryPassword = GenerateTemporaryPassword();
        var user = new User
        {
            Name = name,
            DisplayName = name,
            Email = email,
            Role = role,
            Provider = "email",
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(temporaryPassword),
            IsVerified = false,
        };
        _db.Users.Add(user);
        await _db.SaveChangesAsync();

        return new
        {
            user = new { id = user.Id, name = user.DisplayName, email = user.Email, role = user.Role, plan = user.Plan },
            temporaryPassword,
        };
    }

    public async Task DeleteUser(string userId, string adminUserId)
    {
        if (userId == adminUserId) throw new ForbiddenException("You cannot delete your own admin account");
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
        if (user == null) throw new NotFoundException("User not found");
        var feedbackUserId = Guid.Parse(userId);

        await using var transaction = await _db.Database.BeginTransactionAsync();
        var resumeIds = await _db.Resumes.Where(r => r.UserId == userId).Select(r => r.Id).ToListAsync();
        var documentIds = await _db.ResumeDocuments.Where(d => d.UserId == userId).Select(d => d.Id).ToListAsync();
        var roadmapIds = await _db.PrepRoadmaps.Where(r => r.UserId == userId).Select(r => r.Id).ToListAsync();

        await _db.GapAnswers.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.GapPracticeSessions.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.GapAnalyses.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.ReviewAttempts.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.JobTrackers.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.OutreachDrafts.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.Feedbacks.Where(x => x.UserId == feedbackUserId).ExecuteDeleteAsync();
        await _db.UsageRecords.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.Subscriptions.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.PrepRoadmapProgresses.Where(x => roadmapIds.Contains(x.RoadmapId)).ExecuteDeleteAsync();
        await _db.PrepRoadmaps.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.ChatSessions.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.InterviewSessions.Where(x => x.UserId == userId || (x.ResumeId != null && resumeIds.Contains(x.ResumeId))).ExecuteDeleteAsync();
        await _db.PipelineSessions.Where(x => x.UserId == userId || resumeIds.Contains(x.ResumeId)).ExecuteDeleteAsync();
        await _db.QuestionSets.Where(x => x.ResumeId != null && resumeIds.Contains(x.ResumeId)).ExecuteDeleteAsync();
        await _db.JobEvaluations.Where(x => x.ResumeId != null && resumeIds.Contains(x.ResumeId)).ExecuteDeleteAsync();
        await _db.ResumeDocumentVersions.Where(x => documentIds.Contains(x.DocumentId)).ExecuteDeleteAsync();
        await _db.ResumeDocuments.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.Resumes.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        await _db.Sessions.Where(x => x.UserId == userId).ExecuteDeleteAsync();
        _db.Users.Remove(user);
        await _db.SaveChangesAsync();
        await transaction.CommitAsync();
    }

    public async Task<object> ToggleBillingBypass(string userId)
    {
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
        if (user == null) throw new NotFoundException("User not found");
        user.BillingBypass = !user.BillingBypass;
        user.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        return new { id = user.Id, billingBypass = user.BillingBypass };
    }

    private static string GenerateTemporaryPassword()
    {
        const string upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
        const string lower = "abcdefghijkmnopqrstuvwxyz";
        const string digits = "23456789";
        const string symbols = "!@#$%&*+-_";
        var all = upper + lower + digits + symbols;
        var chars = new char[20];
        chars[0] = upper[RandomNumberGenerator.GetInt32(upper.Length)];
        chars[1] = lower[RandomNumberGenerator.GetInt32(lower.Length)];
        chars[2] = digits[RandomNumberGenerator.GetInt32(digits.Length)];
        chars[3] = symbols[RandomNumberGenerator.GetInt32(symbols.Length)];
        for (var i = 4; i < chars.Length; i++) chars[i] = all[RandomNumberGenerator.GetInt32(all.Length)];
        for (var i = chars.Length - 1; i > 0; i--)
        {
            var j = RandomNumberGenerator.GetInt32(i + 1);
            (chars[i], chars[j]) = (chars[j], chars[i]);
        }
        return new string(chars);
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
