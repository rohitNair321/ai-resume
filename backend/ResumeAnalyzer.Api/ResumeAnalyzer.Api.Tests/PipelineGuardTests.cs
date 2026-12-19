using System.Text;
using Microsoft.Extensions.Caching.Memory;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Modules.Career;
using ResumeAnalyzer.Api.Modules.Job;
using Xunit;

namespace ResumeAnalyzer.Api.Tests;

public class PipelineGuardTests
{
    private static PipelineGuardService NewGuard()
        => new(new MemoryCache(new MemoryCacheOptions()));

    [Fact]
    public void DedupReplay_MatchesSamePdfAndWhitespaceNormalizedJd()
    {
        var guard = NewGuard();
        var pdfBytes = Encoding.UTF8.GetBytes("%PDF-1.4 sample resume content");
        var pdfHash = PipelineGuardService.ComputeHash(pdfBytes);
        var jdHash1 = PipelineGuardService.ComputeJdHash("Senior  Angular   Engineer\n.NET 8");
        var jdHash2 = PipelineGuardService.ComputeJdHash("  senior angular engineer .net 8  ");

        Assert.Equal(jdHash1, jdHash2);

        var replay = new CachedPipelineReplay { ResumePayload = new { id = "r1" } };
        guard.StoreReplay("g:tok-1", pdfHash, jdHash1, replay);

        var hit = guard.TryGetReplay("g:tok-1", pdfHash, jdHash2);
        Assert.NotNull(hit);
        Assert.Same(replay, hit);

        // Different owner scope does not leak cached report
        Assert.Null(guard.TryGetReplay("g:tok-2", pdfHash, jdHash2));
    }

    [Fact]
    public void GuestQuota_BlocksAfterTwoUniqueAnalysesPerIpEvenIfCookieCleared()
    {
        var guard = NewGuard();

        guard.EnsureAndConsumeGuestQuota("tok-1", "203.0.113.10");
        guard.EnsureAndConsumeGuestQuota("tok-2", "203.0.113.10"); // cleared cookie, same IP

        var ex = Assert.Throws<QuotaExceededException>(() =>
            guard.EnsureAndConsumeGuestQuota("tok-3", "203.0.113.10"));
        Assert.Equal(402, ex.StatusCode);
        Assert.Equal("guest_analysis", ex.Metric);
    }

    [Fact]
    public void GuestQuota_BlocksWhenExistingDbSessionCountReachesLimit()
    {
        var guard = NewGuard();

        Assert.Throws<QuotaExceededException>(() =>
            guard.EnsureAndConsumeGuestQuota("tok-existing", "198.51.100.5", existingSessionResumes: 2));
    }

    [Fact]
    public void OptionalJd_ResumeOnlyModeDetectedAndIsolatedFromJdCache()
    {
        Assert.True(JobService.IsResumeOnlyMode(null));
        Assert.True(JobService.IsResumeOnlyMode(""));
        Assert.True(JobService.IsResumeOnlyMode("   \n\t  "));
        Assert.False(JobService.IsResumeOnlyMode("Senior Angular Developer"));

        var guard = NewGuard();
        var pdfHash = PipelineGuardService.ComputeHash(Encoding.UTF8.GetBytes("%PDF-1.4 resume"));
        var emptyHash1 = PipelineGuardService.ComputeJdHash("");
        var emptyHash2 = PipelineGuardService.ComputeJdHash("   ");
        var withJdHash = PipelineGuardService.ComputeJdHash("Senior Angular Developer");

        Assert.Equal(emptyHash1, emptyHash2);
        Assert.NotEqual(emptyHash1, withJdHash);

        var auditReplay = new CachedPipelineReplay { ResumePayload = new { id = "r-audit" } };
        guard.StoreReplay("u:1", pdfHash, emptyHash1, auditReplay);

        Assert.Same(auditReplay, guard.TryGetReplay("u:1", pdfHash, emptyHash2));
        Assert.Null(guard.TryGetReplay("u:1", pdfHash, withJdHash));
    }
}
