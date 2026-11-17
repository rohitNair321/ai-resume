using System.Text;
using System.Text.Json.Nodes;

namespace ResumeAnalyzer.Api.Core.Rag;

/// <summary>
/// Phase 13.6 — NVIDIA NeMo Retriever reranking. Qdrant returns the top-K by embedding
/// cosine (fast, approximate); this cross-encoder re-scores each query↔passage pair for
/// much sharper relevance, and the caller keeps the best N. Entirely optional: disabled,
/// unconfigured, or failing → callers keep the original vector order (graceful fallback).
///
/// Reranking is NOT OpenAI-compatible and lives on a different host than chat/embeddings,
/// so URL + model are configured directly under `Rag:Reranker`. The API key falls back to
/// the shared `Ai:Nvidia:ApiKey` when a dedicated one isn't set.
/// </summary>
public class RerankService
{
    private readonly IHttpClientFactory _httpFactory;
    private readonly IConfiguration _config;
    private readonly ILogger<RerankService> _logger;

    public RerankService(IHttpClientFactory httpFactory, IConfiguration config, ILogger<RerankService> logger)
    {
        _httpFactory = httpFactory;
        _config = config;
        _logger = logger;
    }

    public bool Enabled => _config.GetValue("Rag:Reranker:Enabled", false) && !string.IsNullOrEmpty(ApiKey);

    private string Url => _config["Rag:Reranker:Url"]
        ?? "https://ai.api.nvidia.com/v1/retrieval/nvidia/llama-3_2-nv-rerankqa-1b-v2/reranking";
    private string Model => _config["Rag:Reranker:Model"] ?? "nvidia/llama-3.2-nv-rerankqa-1b-v2";
    private string? ApiKey => _config["Rag:Reranker:ApiKey"] ?? _config["Ai:Nvidia:ApiKey"];

    /// <summary>
    /// Returns the passage indices in descending relevance to the query, or null to signal
    /// "use the original order" (disabled/misconfigured/error/empty).
    /// </summary>
    public async Task<List<int>?> RankOrder(string query, IReadOnlyList<string> passages)
    {
        if (!Enabled || passages.Count == 0 || string.IsNullOrWhiteSpace(query)) return null;

        try
        {
            var passageArr = new JsonArray();
            foreach (var p in passages)
                passageArr.Add(new JsonObject { ["text"] = Truncate(p) });

            var body = new JsonObject
            {
                ["model"] = Model,
                ["query"] = new JsonObject { ["text"] = Truncate(query) },
                ["passages"] = passageArr,
            };

            using var req = new HttpRequestMessage(HttpMethod.Post, Url)
            {
                Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json"),
            };
            req.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", ApiKey);
            req.Headers.Accept.Add(new System.Net.Http.Headers.MediaTypeWithQualityHeaderValue("application/json"));

            var client = _httpFactory.CreateClient();
            client.Timeout = TimeSpan.FromSeconds(20);
            using var res = await client.SendAsync(req);
            var text = await res.Content.ReadAsStringAsync();
            if (!res.IsSuccessStatusCode)
            {
                _logger.LogWarning("[Rerank] {Status} — keeping vector order. {Body}", (int)res.StatusCode, Truncate(text, 300));
                return null;
            }

            // Response: { "rankings": [ { "index": 2, "logit": 5.6 }, ... ] } (already relevance-sorted)
            if (JsonNode.Parse(text)?["rankings"] is not JsonArray rankings) return null;

            var order = new List<int>();
            foreach (var r in rankings)
            {
                var idx = r?["index"]?.GetValue<int>();
                if (idx is >= 0 && idx < passages.Count && !order.Contains(idx.Value))
                    order.Add(idx.Value);
            }
            return order.Count > 0 ? order : null;
        }
        catch (Exception ex)
        {
            _logger.LogWarning("[Rerank] failed, keeping vector order: {Msg}", ex.Message);
            return null;
        }
    }

    private static string Truncate(string s, int max = 4000) => s.Length > max ? s[..max] : s;
}
