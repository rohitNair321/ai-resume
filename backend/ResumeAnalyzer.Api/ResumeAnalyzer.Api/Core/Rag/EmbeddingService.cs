using System.Text;
using System.Text.Json.Nodes;
using ResumeAnalyzer.Api.Config;

namespace ResumeAnalyzer.Api.Core.Rag;

/// <summary>Retrieval embeddings are asymmetric on some models (NVIDIA NV-EmbedQA,
/// nomic): the stored document and the search query use different input types.</summary>
public enum EmbedKind { Passage, Query }

/// <summary>
/// Provider-routed embedding client (Phase 13.1) — mirrors <see cref="AiService"/>'s
/// `Ai:Provider` routing so RAG swaps providers with config, not code:
///   - "ollama"      → native /api/embed  (local dev: nomic-embed-text, 768 dims)
///   - anything else → OpenAI-compatible /embeddings using Ai:{Provider}
///                     (e.g. "nvidia" → nvidia/nv-embedqa-e5-v5, needs input_type)
/// The model name resolves from Ai:{Provider}:Models:Embed.
/// </summary>
public class EmbeddingService
{
    private readonly IHttpClientFactory _httpFactory;
    private readonly IConfiguration _config;
    private readonly ILogger<EmbeddingService> _logger;

    public EmbeddingService(IHttpClientFactory httpFactory, IConfiguration config, ILogger<EmbeddingService> logger)
    {
        _httpFactory = httpFactory;
        _config = config;
        _logger = logger;
    }

    private string Provider => (_config["Ai:Provider"] ?? "ollama").Trim();
    private string Model => _config[$"Ai:{Provider}:Models:{AiModels.Embed}"] ?? "nomic-embed-text";

    /// <summary>Vector width of the configured model — must match the Qdrant collection.</summary>
    public int Dimensions => _config.GetValue("Rag:VectorSize", 768);

    private HttpClient Client()
    {
        var client = _httpFactory.CreateClient("ai");
        client.Timeout = TimeSpan.FromMinutes(5);
        return client;
    }

    public async Task<float[]> Embed(string text, EmbedKind kind = EmbedKind.Passage)
    {
        var result = await EmbedBatch(new[] { text }, kind);
        return result.Count > 0 ? result[0] : Array.Empty<float>();
    }

    public async Task<List<float[]>> EmbedBatch(IReadOnlyList<string> texts, EmbedKind kind = EmbedKind.Passage)
    {
        var clean = texts.Where(t => !string.IsNullOrWhiteSpace(t)).Select(Truncate).ToList();
        if (clean.Count == 0) return new List<float[]>();

        _logger.LogInformation("[Embed] provider={Provider} model={Model} kind={Kind} count={Count}",
            Provider, Model, kind, clean.Count);

        return Provider.Equals("ollama", StringComparison.OrdinalIgnoreCase)
            ? await EmbedOllama(clean)
            : await EmbedOpenAiCompatible(clean, kind);
    }

    // ── Driver: native Ollama (/api/embed supports batch input) ────────────────

    private async Task<List<float[]>> EmbedOllama(List<string> texts)
    {
        var baseUrl = (_config["Ai:Ollama:BaseUrl"] ?? "http://localhost:11434").TrimEnd('/');
        var body = new JsonObject
        {
            ["model"] = Model,
            ["input"] = new JsonArray(texts.Select(t => (JsonNode)JsonValue.Create(t)!).ToArray()),
        };

        using var res = await Client().PostAsync($"{baseUrl}/api/embed",
            new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json"));
        var bodyText = await res.Content.ReadAsStringAsync();
        if (!res.IsSuccessStatusCode)
            throw new Exception($"Ollama embed error: {(int)res.StatusCode} {bodyText}");

        var data = JsonNode.Parse(bodyText);
        if (data?["embeddings"] is not JsonArray arr)
            throw new Exception($"Ollama embed returned no embeddings: {bodyText}");

        return arr.Select(ToVector).ToList();
    }

    // ── Driver: OpenAI-compatible (NVIDIA NIM, OpenAI, ...) ───────────────────

    private async Task<List<float[]>> EmbedOpenAiCompatible(List<string> texts, EmbedKind kind)
    {
        var section = $"Ai:{Provider}";
        var baseUrl = (_config[$"{section}:BaseUrl"]
            ?? throw new Exception($"Missing config {section}:BaseUrl")).TrimEnd('/');
        var apiKey = _config[$"{section}:ApiKey"];
        if (string.IsNullOrEmpty(apiKey))
            throw new Exception($"Missing config {section}:ApiKey — set env var Ai__{Provider}__ApiKey");

        var body = new JsonObject
        {
            ["model"] = Model,
            ["input"] = new JsonArray(texts.Select(t => (JsonNode)JsonValue.Create(t)!).ToArray()),
        };
        // NVIDIA's NV-EmbedQA family requires input_type to distinguish stored
        // passages from search queries; harmless for providers that ignore it.
        if (_config.GetValue($"{section}:EmbedRequiresInputType", Provider.Equals("nvidia", StringComparison.OrdinalIgnoreCase)))
            body["input_type"] = kind == EmbedKind.Query ? "query" : "passage";

        using var req = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl}/embeddings")
        {
            Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json"),
        };
        req.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", apiKey);

        using var res = await Client().SendAsync(req);
        var bodyText = await res.Content.ReadAsStringAsync();
        if (!res.IsSuccessStatusCode)
            throw new Exception($"{Provider} embed error: {(int)res.StatusCode} {bodyText}");

        var data = JsonNode.Parse(bodyText);
        if (data?["data"] is not JsonArray arr)
            throw new Exception($"{Provider} embed returned no data: {bodyText}");

        // Preserve request order — the spec returns an "index" per item.
        return arr
            .OrderBy(d => d?["index"]?.GetValue<int>() ?? 0)
            .Select(d => ToVector(d?["embedding"]))
            .ToList();
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    private static float[] ToVector(JsonNode? node) =>
        node is not JsonArray v
            ? Array.Empty<float>()
            : v.Select(x => (float)(x?.GetValue<double>() ?? 0)).ToArray();

    /// <summary>Embedding models have a hard context window; keep chunks well inside it.</summary>
    private static string Truncate(string t) => t.Length > 6000 ? t[..6000] : t;
}
