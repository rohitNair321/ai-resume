using DocumentFormat.OpenXml.Drawing.Charts;
using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.Billing;

/// <summary>
/// Plan resolution + monthly usage metering + feature gating (Phase 11).
/// Quota breaches throw QuotaExceededException (HTTP 402, upgrade:true).
/// </summary>
public class PlanService
{
    private readonly AppDbContext _db;
    private readonly ILogger<PlanService> _logger;
    private readonly IWebHostEnvironment _environment;

    public PlanService(AppDbContext db, ILogger<PlanService> logger, IWebHostEnvironment environment)
    {
        _db = db;
        _logger = logger;
        _environment = environment;
    }

    private static string CurrentPeriod => DateTime.UtcNow.ToString("yyyy-MM");

    public async Task<string> GetPlan(string userId)
    {
        var plan = await _db.Users.Where(u => u.Id == userId).Select(u => u.Plan).FirstOrDefaultAsync();
        return Plans.IsValid(plan ?? "") ? plan! : Plans.Free;
    }

    private Task<bool> HasBillingBypass(string userId)
        => _db.Users.Where(u => u.Id == userId).Select(u => u.BillingBypass).FirstOrDefaultAsync();

    /// <summary>True if the user's plan gets the premium (cloud) AI model tier.</summary>
    public async Task<bool> IsPremium(string userId)
        => PlanLimits.For(await GetPlan(userId)).CloudAi;

    /// <summary>Throw 402 if the metric's monthly limit is already reached, else record one use.</summary>
    public async Task EnsureAndConsume(string userId, string metric)
    {
        if (_environment.IsDevelopment())
        {
            _logger.LogWarning("[PlanService] Bypassing billing quota check in Development environment");
            return;
        }

        if (await HasBillingBypass(userId)) return;

        var plan = await GetPlan(userId);
        var limit = PlanLimits.For(plan).LimitFor(metric);

        if (limit == 0)
            throw new QuotaExceededException(UpgradeMessage(metric, plan), metric);

        if (limit == PlanLimits.Unlimited)
        {
            await Increment(userId, metric);
            //var used = await GetUsage(userId, metric);
            //if (used >= limit)
            //    throw new QuotaExceededException(UpgradeMessage(metric, plan), metric);
            return;
        }

        if (!await TryConsume(userId, metric, limit))
        {
            throw new QuotaExceededException(UpgradeMessage(metric, plan), metric);
        }

    }



    /// <summary>Throw 402 unless the user's plan includes premium features (tailor, cover letter, …).</summary>
    public async Task EnsurePremiumFeature(string userId, string featureLabel)
    {
        if (_environment.IsDevelopment())
        {
            _logger.LogWarning("[PlanService] Bypassing billing quota check in Development environment");
            return;
        }

        if (await HasBillingBypass(userId)) return;

        var plan = await GetPlan(userId);
        if (!PlanLimits.For(plan).PremiumFeatures)
            throw new QuotaExceededException($"{featureLabel} is a Pro feature. Upgrade to unlock it.");
    }

    public async Task<object> GetSummary(string userId)
    {
        var plan = await GetPlan(userId);
        var limits = PlanLimits.For(plan);
        var period = CurrentPeriod;

        var counts = await _db.UsageRecords
            .Where(u => u.UserId == userId && u.Period == period)
            .ToDictionaryAsync(u => u.Metric, u => u.Count);

        object Metric(string metric) => new
        {
            used = counts.GetValueOrDefault(metric, 0),
            limit = limits.LimitFor(metric),          // -1 = unlimited, 0 = not allowed
        };

        return new
        {
            plan,
            period,
            limits = new
            {
                exportsAllowed = limits.ExportsAllowed,
                premiumFeatures = limits.PremiumFeatures,
                cloudAi = limits.CloudAi,
            },
            usage = new
            {
                resumeAnalysis = Metric(UsageMetrics.ResumeAnalysis),
                mockInterview = Metric(UsageMetrics.MockInterview),
                export = Metric(UsageMetrics.Export),
            },
        };
    }

    // ── internals ────────────────────────────────────────────────────────────

    //private Task<int> GetUsage(string userId, string metric)
    //{
    //    var period = CurrentPeriod;
    //    return _db.UsageRecords
    //        .Where(u => u.UserId == userId && u.Metric == metric && u.Period == period)
    //        .Select(u => u.Count)
    //        .FirstOrDefaultAsync();
    //}

    private async Task<bool> TryConsume(string userId, string metric, int limit)
    {
        var period = CurrentPeriod;

        // 1. Atomic check + increment in one SQL UPDATE (Postgres locks the row)
        var affected = await _db.UsageRecords
            .Where(u => u.UserId == userId && u.Metric == metric && u.Period == period && u.Count < limit)
            .ExecuteUpdateAsync(s => s
                .SetProperty(u => u.Count, u => u.Count + 1)
                .SetProperty(u => u.UpdatedAt, DateTime.UtcNow));

        if (affected > 0) return true;

        // 2. If a row already exists, affected == 0 means Count >= limit (quota exhausted)
        var exists = await _db.UsageRecords
            .AnyAsync(u => u.UserId == userId && u.Metric == metric && u.Period == period);
        
        if (exists) return false;

        //3. No row yet for this month -> insert Count = 1
        try
        {
            _db.UsageRecords.Add(new UsageRecord { UserId = userId, Metric = metric, Period = period, Count = 1 });
            await _db.SaveChangesAsync();
            return true;
        }
        catch (DbUpdateException)
        {
            //Two first-time requests raised on INSERT - retry the guarded increment
            _db.ChangeTracker.Clear();
            var retryAffected = await _db.UsageRecords
                .Where(u => u.UserId == userId && u.Metric == metric && u.Period == period && u.Count < limit)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(u => u.Count, u => u.Count + 1)
                    .SetProperty(u => u.UpdatedAt, DateTime.UtcNow));

            return retryAffected > 0;
        }
    }

    private async Task Increment(string userId, string metric)
    {
        var period = CurrentPeriod;
        // Atomic upsert-increment on the unique (user, metric, period) index.
        var affected = await _db.UsageRecords
            .Where(u => u.UserId == userId && u.Metric == metric && u.Period == period)
            .ExecuteUpdateAsync(s => s
                .SetProperty(u => u.Count, u => u.Count + 1)
                .SetProperty(u => u.UpdatedAt, DateTime.UtcNow));

        if (affected == 0)
        {
            try
            {
                _db.UsageRecords.Add(new UsageRecord { UserId = userId, Metric = metric, Period = period, Count = 1 });
                await _db.SaveChangesAsync();
            }
            catch (DbUpdateException)
            {
                // Raced with another request that inserted the row first — retry the increment.
                _db.ChangeTracker.Clear();
                await _db.UsageRecords
                    .Where(u => u.UserId == userId && u.Metric == metric && u.Period == period)
                    .ExecuteUpdateAsync(s => s
                        .SetProperty(u => u.Count, u => u.Count + 1)
                        .SetProperty(u => u.UpdatedAt, DateTime.UtcNow));
            }
        }
    }

    private static string UpgradeMessage(string metric, string plan)
    {
        var what = metric switch
        {
            UsageMetrics.ResumeAnalysis => "resume analyses",
            UsageMetrics.MockInterview => "mock interviews",
            UsageMetrics.Export => "exports",
            _ => "this feature",
        };
        return plan == Plans.Free
            ? $"You've reached your free monthly limit for {what}. Upgrade to Pro for unlimited access."
            : $"You've reached your plan limit for {what}.";
    }
}
