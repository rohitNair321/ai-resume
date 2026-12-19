using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Caching.Memory;
using ResumeAnalyzer.Api.Common;

namespace ResumeAnalyzer.Api.Modules.Career;

public sealed class CachedPipelineReplay
{
    public object ResumePayload { get; init; } = new();
    public object JobMatchData { get; init; } = new();
    public object QuestionsResponse { get; init; } = new();
    public object? GapData { get; init; }
}

/// <summary>
/// P1.8 FinOps &amp; data-hygiene guard for the resume analysis SSE pipeline:
/// 1. SHA-256 content-hash deduplication (same PDF bytes + normalized JD within 24h replays
///    instantly with 0 LLM tokens and 0 duplicate DB rows).
/// 2. Dual guest daily quota (enforced per guest session token AND per client IP) so clearing
///    cookies or refreshing in Incognito cannot drain cloud AI tokens indefinitely.
/// </summary>
public class PipelineGuardService
{
    public const int MaxGuestAnalysesPerDay = 2;
    private static readonly TimeSpan Window = TimeSpan.FromHours(24);
    private readonly IMemoryCache _cache;
    private readonly object _quotaLock = new();

    public PipelineGuardService(IMemoryCache cache)
    {
        _cache = cache;
    }

    public static string ComputeHash(byte[] bytes)
        => Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();

    public static string ComputeJdHash(string? jobDescription)
    {
        var normalized = Regex.Replace((jobDescription ?? "").Trim().ToLowerInvariant(), @"\s+", " ");
        return ComputeHash(Encoding.UTF8.GetBytes(normalized));
    }

    public static string BuildDedupKey(string ownerScope, string pdfHash, string jdHash)
        => $"pipeline:dedup:{ownerScope}:{pdfHash}:{jdHash}";

    public CachedPipelineReplay? TryGetReplay(string ownerScope, string pdfHash, string jdHash)
    {
        var key = BuildDedupKey(ownerScope, pdfHash, jdHash);
        return _cache.TryGetValue<CachedPipelineReplay>(key, out var cached) ? cached : null;
    }

    public void StoreReplay(string ownerScope, string pdfHash, string jdHash, CachedPipelineReplay replay)
    {
        var key = BuildDedupKey(ownerScope, pdfHash, jdHash);
        _cache.Set(key, replay, new MemoryCacheEntryOptions
        {
            AbsoluteExpirationRelativeToNow = Window,
        });
    }

    /// <summary>
    /// Atomically checks and increments guest usage against BOTH the guest session token
    /// and the client IP (24h window). Throws <see cref="QuotaExceededException"/> (HTTP 402)
    /// when either bucket reaches <see cref="MaxGuestAnalysesPerDay"/>.
    /// </summary>
    public void EnsureAndConsumeGuestQuota(string? sessionToken, string? clientIp, int existingSessionResumes = 0)
    {
        var ipKey = !string.IsNullOrWhiteSpace(clientIp) ? $"pipeline:guest:ip:{clientIp.Trim()}" : null;
        var tokKey = !string.IsNullOrWhiteSpace(sessionToken) ? $"pipeline:guest:tok:{sessionToken.Trim()}" : null;

        lock (_quotaLock)
        {
            var ipCount = ipKey != null && _cache.TryGetValue<int>(ipKey, out var ipc) ? ipc : 0;
            var tokCount = tokKey != null && _cache.TryGetValue<int>(tokKey, out var tc) ? tc : 0;
            var effectiveTokCount = Math.Max(tokCount, existingSessionResumes);

            if (ipCount >= MaxGuestAnalysesPerDay || effectiveTokCount >= MaxGuestAnalysesPerDay)
            {
                throw new QuotaExceededException(
                    $"You've used your {MaxGuestAnalysesPerDay} free guest analyses for today. Create a free account to continue and save your progress.",
                    "guest_analysis");
            }

            if (ipKey != null)
            {
                _cache.Set(ipKey, ipCount + 1, new MemoryCacheEntryOptions
                {
                    AbsoluteExpirationRelativeToNow = Window,
                });
            }

            if (tokKey != null)
            {
                _cache.Set(tokKey, effectiveTokCount + 1, new MemoryCacheEntryOptions
                {
                    AbsoluteExpirationRelativeToNow = Window,
                });
            }
        }
    }
}
