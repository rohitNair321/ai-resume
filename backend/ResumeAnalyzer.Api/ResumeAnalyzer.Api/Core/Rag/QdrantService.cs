using System.Text;
using System.Text.Json.Nodes;

namespace ResumeAnalyzer.Api.Core.Rag;

public record VectorPoint(string Id, float[] Vector, JsonObject Payload);
public record VectorHit(string Id, double Score, JsonObject Payload)
{
    public string Text => Payload["text"]?.ToString() ?? "";
}

/// <summary>
/// Qdrant REST client (Phase 13.1). Local dev runs the container
/// (`docker run -p 6333:6333 qdrant/qdrant`); production points at Qdrant Cloud
/// via Rag:Qdrant:Url + Rag:Qdrant:ApiKey. Cosine distance over the embedding
/// model's vector width (Rag:VectorSize).
/// </summary>
public class QdrantService
{
    private readonly IHttpClientFactory _httpFactory;
    private readonly IConfiguration _config;
    private readonly ILogger<QdrantService> _logger;

    // Guards the one-time collection bootstrap per process.
    private static readonly SemaphoreSlim EnsureLock = new(1, 1);
    private static readonly HashSet<string> Ensured = new();

    public QdrantService(IHttpClientFactory httpFactory, IConfiguration config, ILogger<QdrantService> logger)
    {
        _httpFactory = httpFactory;
        _config = config;
        _logger = logger;
    }

    public string BaseUrl => (_config["Rag:Qdrant:Url"] ?? "http://localhost:6333").TrimEnd('/');
    public string Collection => _config["Rag:Collection"] ?? "prepai_chunks";
    private string? ApiKey => _config["Rag:Qdrant:ApiKey"];

    private HttpRequestMessage Request(HttpMethod method, string path, JsonNode? body = null)
    {
        var req = new HttpRequestMessage(method, $"{BaseUrl}{path}");
        if (!string.IsNullOrEmpty(ApiKey)) req.Headers.Add("api-key", ApiKey);   // Qdrant Cloud
        if (body != null)
            req.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");
        return req;
    }

    private HttpClient Client()
    {
        var c = _httpFactory.CreateClient();
        c.Timeout = TimeSpan.FromSeconds(30);
        return c;
    }

    public async Task<bool> IsHealthy()
    {
        try
        {
            using var res = await Client().SendAsync(Request(HttpMethod.Get, "/healthz"));
            return res.IsSuccessStatusCode;
        }
        catch (Exception ex)
        {
            _logger.LogWarning("[Qdrant] health check failed at {Url}: {Msg}", BaseUrl, ex.Message);
            return false;
        }
    }

    /// <summary>Create the collection on first use. Idempotent and safe to call per request.</summary>
    public async Task EnsureCollection(int vectorSize)
    {
        var key = $"{BaseUrl}/{Collection}";
        if (Ensured.Contains(key)) return;

        await EnsureLock.WaitAsync();
        try
        {
            if (Ensured.Contains(key)) return;

            using (var probe = await Client().SendAsync(Request(HttpMethod.Get, $"/collections/{Collection}")))
            {
                if (probe.IsSuccessStatusCode) { Ensured.Add(key); return; }
            }

            var body = new JsonObject
            {
                ["vectors"] = new JsonObject { ["size"] = vectorSize, ["distance"] = "Cosine" },
            };
            using var res = await Client().SendAsync(Request(HttpMethod.Put, $"/collections/{Collection}", body));
            var text = await res.Content.ReadAsStringAsync();

            // A concurrent creator may have won the race — that's fine.
            if (!res.IsSuccessStatusCode && !text.Contains("already exists", StringComparison.OrdinalIgnoreCase))
                throw new Exception($"Qdrant create collection failed: {(int)res.StatusCode} {text}");

            // Payload index makes the per-user filter cheap as the collection grows.
            await TryCreatePayloadIndex("userId");
            _logger.LogInformation("[Qdrant] collection '{Collection}' ready (size={Size}, Cosine)", Collection, vectorSize);
            Ensured.Add(key);
        }
        finally { EnsureLock.Release(); }
    }

    private async Task TryCreatePayloadIndex(string field)
    {
        try
        {
            var body = new JsonObject { ["field_name"] = field, ["field_schema"] = "keyword" };
            using var res = await Client().SendAsync(
                Request(HttpMethod.Put, $"/collections/{Collection}/index?wait=true", body));
            if (!res.IsSuccessStatusCode)
                _logger.LogDebug("[Qdrant] payload index on '{Field}' not created ({Status})", field, (int)res.StatusCode);
        }
        catch (Exception ex) { _logger.LogDebug("[Qdrant] payload index error: {Msg}", ex.Message); }
    }

    public async Task Upsert(IReadOnlyList<VectorPoint> points)
    {
        if (points.Count == 0) return;

        var arr = new JsonArray();
        foreach (var p in points)
        {
            arr.Add(new JsonObject
            {
                ["id"] = p.Id,   // must be a UUID or uint64
                ["vector"] = new JsonArray(p.Vector.Select(f => (JsonNode)JsonValue.Create(f)!).ToArray()),
                ["payload"] = p.Payload.DeepClone(),
            });
        }

        var body = new JsonObject { ["points"] = arr };
        using var res = await Client().SendAsync(
            Request(HttpMethod.Put, $"/collections/{Collection}/points?wait=true", body));
        var text = await res.Content.ReadAsStringAsync();
        if (!res.IsSuccessStatusCode)
            throw new Exception($"Qdrant upsert failed: {(int)res.StatusCode} {text}");

        _logger.LogInformation("[Qdrant] upserted {Count} points", points.Count);
    }

    /// <summary>Vector search, optionally constrained to exact payload matches (e.g. userId).</summary>
    public async Task<List<VectorHit>> Search(
        float[] vector, int limit = 5, Dictionary<string, string>? mustMatch = null, double? scoreThreshold = null)
    {
        var body = new JsonObject
        {
            ["vector"] = new JsonArray(vector.Select(f => (JsonNode)JsonValue.Create(f)!).ToArray()),
            ["limit"] = limit,
            ["with_payload"] = true,
        };
        if (scoreThreshold != null) body["score_threshold"] = scoreThreshold;

        if (mustMatch is { Count: > 0 })
        {
            var must = new JsonArray();
            foreach (var (k, v) in mustMatch)
                must.Add(new JsonObject { ["key"] = k, ["match"] = new JsonObject { ["value"] = v } });
            body["filter"] = new JsonObject { ["must"] = must };
        }

        using var res = await Client().SendAsync(
            Request(HttpMethod.Post, $"/collections/{Collection}/points/search", body));
        var text = await res.Content.ReadAsStringAsync();
        if (!res.IsSuccessStatusCode)
            throw new Exception($"Qdrant search failed: {(int)res.StatusCode} {text}");

        var hits = new List<VectorHit>();
        if (JsonNode.Parse(text)?["result"] is JsonArray results)
        {
            foreach (var r in results)
            {
                hits.Add(new VectorHit(
                    r?["id"]?.ToString() ?? "",
                    r?["score"]?.GetValue<double>() ?? 0,
                    r?["payload"]?.DeepClone() as JsonObject ?? new JsonObject()));
            }
        }
        return hits;
    }

    /// <summary>Count points matching the given payload fields (e.g. is a resume indexed?).</summary>
    public async Task<long> Count(Dictionary<string, string> mustMatch)
    {
        var body = new JsonObject { ["exact"] = true };
        if (mustMatch.Count > 0)
        {
            var must = new JsonArray();
            foreach (var (k, v) in mustMatch)
                must.Add(new JsonObject { ["key"] = k, ["match"] = new JsonObject { ["value"] = v } });
            body["filter"] = new JsonObject { ["must"] = must };
        }

        using var res = await Client().SendAsync(Request(HttpMethod.Post, $"/collections/{Collection}/points/count", body));
        if (!res.IsSuccessStatusCode) return 0;
        var data = JsonNode.Parse(await res.Content.ReadAsStringAsync());
        return data?["result"]?["count"]?.GetValue<long>() ?? 0;
    }

    /// <summary>Delete every point matching the given payload fields (re-index cleanup).</summary>
    public async Task DeleteByPayload(Dictionary<string, string> mustMatch)
    {
        if (mustMatch.Count == 0) return;

        var must = new JsonArray();
        foreach (var (k, v) in mustMatch)
            must.Add(new JsonObject { ["key"] = k, ["match"] = new JsonObject { ["value"] = v } });

        var body = new JsonObject { ["filter"] = new JsonObject { ["must"] = must } };
        using var res = await Client().SendAsync(
            Request(HttpMethod.Post, $"/collections/{Collection}/points/delete?wait=true", body));
        if (!res.IsSuccessStatusCode)
            _logger.LogWarning("[Qdrant] delete failed: {Status} {Body}",
                (int)res.StatusCode, await res.Content.ReadAsStringAsync());
    }
}
