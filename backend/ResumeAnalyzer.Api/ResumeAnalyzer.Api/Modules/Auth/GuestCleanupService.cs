using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.Auth;

/// <summary>
/// Periodic background cleanup for abandoned guest data (P1.8):
/// Deletes expired guest sessions and orphaned unlinked guest resumes (&gt;24h old)
/// along with their associated question sets, gap analyses, and pipeline sessions.
/// </summary>
public class GuestCleanupService : BackgroundService
{
    private static readonly TimeSpan InitialDelay = TimeSpan.FromMinutes(2);
    private static readonly TimeSpan SweepInterval = TimeSpan.FromHours(6);
    private static readonly TimeSpan GuestRetention = TimeSpan.FromHours(24);

    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<GuestCleanupService> _logger;

    public GuestCleanupService(IServiceScopeFactory scopeFactory, ILogger<GuestCleanupService> logger)
    {
        _scopeFactory = scopeFactory;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await Task.Delay(InitialDelay, stoppingToken);
        }
        catch (OperationCanceledException)
        {
            return;
        }

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await RunCleanupOnce(stoppingToken);
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "[GuestCleanup] Sweep failed; will retry on next interval");
            }

            try
            {
                await Task.Delay(SweepInterval, stoppingToken);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    public async Task RunCleanupOnce(CancellationToken ct = default)
    {
        using var scope = _scopeFactory.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        var now = DateTime.UtcNow;
        var cutoff = now.Subtract(GuestRetention);

        // 1. Delete expired guest sessions
        var deletedSessions = await db.Sessions
            .Where(s => s.UserId == null && s.ExpiresAt < now)
            .ExecuteDeleteAsync(ct);

        // 2. Find orphaned guest resumes older than 24h (oldest first for deterministic Take)
        var orphanResumeIds = await db.Resumes
            .Where(r => r.UserId == null && r.CreatedAt < cutoff)
            .OrderBy(r => r.CreatedAt)
            .Select(r => r.Id)
            .Take(200)
            .ToListAsync(ct);

        var deletedResumes = 0;
        if (orphanResumeIds.Count > 0)
        {
            await db.QuestionSets
                .Where(q => q.ResumeId != null && orphanResumeIds.Contains(q.ResumeId))
                .ExecuteDeleteAsync(ct);

            await db.GapAnalyses
                .Where(g => g.UserId == null && g.ResumeId != null && orphanResumeIds.Contains(g.ResumeId))
                .ExecuteDeleteAsync(ct);

            await db.PipelineSessions
                .Where(p => p.UserId == null && p.ResumeId != null && orphanResumeIds.Contains(p.ResumeId))
                .ExecuteDeleteAsync(ct);

            deletedResumes = await db.Resumes
                .Where(r => orphanResumeIds.Contains(r.Id))
                .ExecuteDeleteAsync(ct);
        }

        // 3. Delete any remaining orphaned guest pipeline sessions older than 24h
        var deletedPipelines = await db.PipelineSessions
            .Where(p => p.UserId == null && p.CreatedAt < cutoff)
            .ExecuteDeleteAsync(ct);

        if (deletedSessions > 0 || deletedResumes > 0 || deletedPipelines > 0)
        {
            _logger.LogInformation(
                "[GuestCleanup] Purged {Sessions} expired guest sessions, {Resumes} orphan guest resumes, {Pipelines} orphan pipelines",
                deletedSessions, deletedResumes, deletedPipelines);
        }
    }
}
