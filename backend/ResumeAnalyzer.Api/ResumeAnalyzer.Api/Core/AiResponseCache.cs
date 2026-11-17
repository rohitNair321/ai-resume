using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Caching.Memory;
using ResumeAnalyzer.Api.Core.Rag;

namespace ResumeAnalyzer.Api.Core;

/// <summary>
/// Phase 13.4 — caches non-streaming AI completions so identical (and, optionally,
/// near-identical) prompts skip the model call. Two tiers:
///   1. Exact — SHA-256 of provider|model|jsonMode|normalized-prompt in IMemoryCache. Always safe.
///   2. Semantic (opt-in, `Ai:Cache:Semantic`) — embeds the prompt and returns a cached completion
///      only when cosine ≥ a high threshold (default 0.985). Bounded in-process ring buffer.
/// Deterministic tasks (job-match extraction, gap analysis) benefit most; the exact tier makes
/// retries and identical re-runs free.
/// </summary>
public class AiResponseCache
{
    private readonly IMemoryCache _mem;
    private readonly EmbeddingService _embed;
    private readonly IConfiguration _config;
    private readonly ILogger<AiResponseCache> _logger;

    // Bounded semantic store (most-recent-N). Guarded by _semLock.
    private readonly LinkedList<SemEntry> _sem = new();
    private readonly object _semLock = new();

    private sealed record SemEntry(string Bucket, float[] Vector, string Completion);

    public AiResponseCache(IMemoryCache mem, EmbeddingService embed, IConfiguration config, ILogger<AiResponseCache> logger)
    {
        _mem = mem;
        _embed = embed;
        _config = config;
        _logger = logger;
    }

    public bool Enabled => _config.GetValue("Ai:Cache:Enabled", true);
    private bool Semantic => _config.GetValue("Ai:Cache:Semantic", false);
    private int TtlMinutes => _config.GetValue("Ai:Cache:TtlMinutes", 360);
    private int SemanticMax => _config.GetValue("Ai:Cache:SemanticMaxEntries", 500);
    private double SemanticThreshold => _config.GetValue("Ai:Cache:SemanticThreshold", 0.985);

    // ── Lookup ────────────────────────────────────────────────────────────────

    public async Task<string?> Get(string provider, string model, bool jsonMode, string prompt)
    {
        if (!Enabled) return null;

        var key = Hash(provider, model, jsonMode, prompt);
        if (_mem.TryGetValue(key, out string? hit) && hit != null)
        {
            _logger.LogInformation("[AiCache] exact hit model={Model}", model);
            return hit;
        }

        if (Semantic)
        {
            var bucket = Bucket(provider, model, jsonMode);
            try
            {
                var vec = await _embed.Embed(prompt, EmbedKind.Passage);
                if (vec.Length > 0)
                {
                    var best = BestSemantic(bucket, vec);
                    if (best != null)
                    {
                        _logger.LogInformation("[AiCache] semantic hit model={Model} sim>={Thr}", model, SemanticThreshold);
                        _mem.Set(key, best, TimeSpan.FromMinutes(TtlMinutes));   // promote to exact tier
                        return best;
                    }
                }
            }
            catch (Exception ex) { _logger.LogDebug("[AiCache] semantic lookup skipped: {Msg}", ex.Message); }
        }

        return null;
    }

    // ── Store ─────────────────────────────────────────────────────────────────

    public async Task Set(string provider, string model, bool jsonMode, string prompt, string completion)
    {
        if (!Enabled || string.IsNullOrEmpty(completion)) return;

        _mem.Set(Hash(provider, model, jsonMode, prompt), completion, TimeSpan.FromMinutes(TtlMinutes));

        if (Semantic)
        {
            try
            {
                var vec = await _embed.Embed(prompt, EmbedKind.Passage);
                if (vec.Length > 0) AddSemantic(Bucket(provider, model, jsonMode), vec, completion);
            }
            catch (Exception ex) { _logger.LogDebug("[AiCache] semantic store skipped: {Msg}", ex.Message); }
        }
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    private static string Bucket(string provider, string model, bool jsonMode) => $"{provider}|{model}|{jsonMode}";

    private static string Hash(string provider, string model, bool jsonMode, string prompt)
    {
        var basis = $"{Bucket(provider, model, jsonMode)}|{Normalize(prompt)}";
        return "aicache:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(basis)));
    }

    /// <summary>Collapse runs of whitespace so trivially-reformatted prompts still hit the exact tier.</summary>
    public static string Normalize(string s) =>
        string.Join(' ', s.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));

    private string? BestSemantic(string bucket, float[] query)
    {
        lock (_semLock)
        {
            double best = 0; string? bestCompletion = null;
            foreach (var e in _sem)
            {
                if (e.Bucket != bucket) continue;
                var sim = Cosine(query, e.Vector);
                if (sim > best) { best = sim; bestCompletion = e.Completion; }
            }
            return best >= SemanticThreshold ? bestCompletion : null;
        }
    }

    private void AddSemantic(string bucket, float[] vector, string completion)
    {
        lock (_semLock)
        {
            _sem.AddFirst(new SemEntry(bucket, vector, completion));
            while (_sem.Count > SemanticMax) _sem.RemoveLast();
        }
    }

    public static double Cosine(float[] a, float[] b)
    {
        if (a.Length == 0 || b.Length == 0 || a.Length != b.Length) return 0;
        double dot = 0, na = 0, nb = 0;
        for (var i = 0; i < a.Length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
        return na == 0 || nb == 0 ? 0 : dot / (Math.Sqrt(na) * Math.Sqrt(nb));
    }
}
