using System.Collections.Concurrent;
using System.Net;

namespace ResumeAnalyzer.Api.Core;

/// <summary>
/// Process-wide per-provider circuit breaker for cloud AI failover (Sprint 2 Point #2).
/// When a provider returns a transient rate-limit or availability error (429/503/502/504/timeout),
/// it is placed on a short cooldown (default 2 minutes) so subsequent requests route straight
/// to healthy fallback providers without burning latency on a throttled upstream.
/// </summary>
public class AiProviderCircuitBreaker
{
    public static readonly TimeSpan DefaultCooldown = TimeSpan.FromMinutes(2);

    private readonly ConcurrentDictionary<string, DateTimeOffset> _openUntil = new(StringComparer.OrdinalIgnoreCase);
    private readonly Func<DateTimeOffset> _utcNow;

    public AiProviderCircuitBreaker() : this(() => DateTimeOffset.UtcNow) { }

    public AiProviderCircuitBreaker(Func<DateTimeOffset> utcNow)
    {
        _utcNow = utcNow;
    }

    public bool IsOpen(string provider)
    {
        if (string.IsNullOrWhiteSpace(provider)) return false;
        if (!_openUntil.TryGetValue(provider, out var until)) return false;

        if (_utcNow() < until) return true;

        _openUntil.TryRemove(provider, out _);
        return false;
    }

    public void Trip(string provider, TimeSpan? cooldown = null)
    {
        if (string.IsNullOrWhiteSpace(provider)) return;
        var duration = cooldown ?? DefaultCooldown;
        _openUntil[provider] = _utcNow().Add(duration);
    }

    public void Reset(string provider)
    {
        if (string.IsNullOrWhiteSpace(provider)) return;
        _openUntil.TryRemove(provider, out _);
    }

    /// <summary>
    /// Orders providers with healthy (closed-circuit) ones first in configured priority order,
    /// followed by any open-circuit providers as a last-resort fallback if every provider is throttled.
    /// </summary>
    public IReadOnlyList<string> OrderCandidates(IReadOnlyList<string> configuredChain)
    {
        var healthy = new List<string>(configuredChain.Count);
        var coolingDown = new List<string>(configuredChain.Count);

        foreach (var provider in configuredChain)
        {
            if (IsOpen(provider)) coolingDown.Add(provider);
            else healthy.Add(provider);
        }

        healthy.AddRange(coolingDown);
        return healthy;
    }

    public static bool IsFailoverStatusCode(HttpStatusCode status) => (int)status is
        408 or // Request Timeout
        429 or // Too Many Requests (rate limit / quota exhausted)
        500 or // Internal Server Error
        502 or // Bad Gateway
        503 or // Service Unavailable (high demand)
        504 or // Gateway Timeout
        529;   // Provider overloaded
}
