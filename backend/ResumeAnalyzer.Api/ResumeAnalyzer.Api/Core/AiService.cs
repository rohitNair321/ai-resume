using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ResumeAnalyzer.Api.Core;

/// <summary>
/// Provider-routed LLM client + SSE helpers.
///
/// `Ai:Provider` selects the driver:
///   - "ollama"        → native Ollama /api/chat protocol (local dev, free tier)
///   - anything else   → OpenAI-compatible /chat/completions using the config
///                       section Ai:{Provider} (e.g. "nvidia" → Ai:Nvidia).
///                       Works for NVIDIA NIM, Groq, OpenAI, Together, ...
///
/// Callers pass AiModels task keys (Parser/Question/Reasoner); the concrete
/// model name comes from Ai:{Provider}:Models:{TaskKey}. Generate() returns
/// repaired JSON; GenerateText() returns clean prose.
/// </summary>
public class AiService
{
    private readonly IHttpClientFactory _httpFactory;
    private readonly IConfiguration _config;
    private readonly AiTier _tier;
    private readonly ILogger<AiService> _logger;
    private readonly AiResponseCache? _cache;

    // `cache` is optional so the JSON-repair unit tests can construct AiService directly.
    public AiService(IHttpClientFactory httpFactory, IConfiguration config, AiTier tier,
        ILogger<AiService> logger, AiResponseCache? cache = null)
    {
        _httpFactory = httpFactory;
        _config = config;
        _tier = tier;
        _logger = logger;
        _cache = cache;
    }

    private string Provider => (_config["Ai:Provider"] ?? "ollama").Trim();

    private string ResolveModel(string taskKey)
    {
        // Premium-plan requests use the premium model set when one is configured
        // for this provider+task; otherwise everyone falls back to the standard model.
        if (_tier.Premium)
        {
            var premium = _config[$"Ai:{Provider}:PremiumModels:{taskKey}"];
            if (!string.IsNullOrWhiteSpace(premium)) return premium;
        }
        return _config[$"Ai:{Provider}:Models:{taskKey}"]
               ?? taskKey; // fallback: treat the argument as a literal model name
    }

    private HttpClient Client()
    {
        var client = _httpFactory.CreateClient("ai");
        var defaultSeconds = Provider.Equals("ollama", StringComparison.OrdinalIgnoreCase) ? 300 : 90;
        var timeoutSeconds = _config.GetValue<int?>("Ai:TimeoutSeconds") ?? defaultSeconds;
        client.Timeout = TimeSpan.FromSeconds(Math.Clamp(timeoutSeconds, 15, 600));
        return client;
    }

    // ── Public API (unchanged shape — all module services depend on it) ───────

    public async Task<JsonNode> Generate(string taskKey, string prompt, double? temperature = null)
    {
        var raw = await Chat(taskKey, prompt, jsonMode: true, temperature: temperature);
        return ParseJson(raw);
    }

    /// <summary>
    /// Schema-enforced JSON (Phase 13.4). Passes the schema to the model where the driver
    /// supports it (Ollama `format`), validates the parsed result against <paramref name="spec"/>,
    /// and does ONE corrective retry (feeding the validation errors back) before returning the
    /// best-effort result. Callers get output that conforms far more reliably than prompt-only JSON.
    /// </summary>
    public async Task<JsonNode> GenerateSchema(string taskKey, string prompt, JsonSchemaSpec spec, double? temperature = null)
    {
        var raw = await Chat(taskKey, prompt, jsonMode: true, schema: spec, temperature: temperature);
        var node = ParseJson(raw);
        var errors = spec.Validate(node);
        if (errors.Count == 0) return node;

        _logger.LogInformation("[AI] schema mismatch ({Count} errors) — retrying once", errors.Count);
        var retryPrompt = prompt +
            "\n\nYour previous JSON did not match the required schema. Fix these problems and return ONLY valid JSON:\n- " +
            string.Join("\n- ", errors.Take(8));
        var raw2 = await Chat(taskKey, retryPrompt, jsonMode: true, schema: spec, temperature: temperature);
        var node2 = ParseJson(raw2);
        return spec.IsValid(node2) ? node2 : node;   // fall back to the first attempt if still invalid
    }

    /// <summary>Free-form text — no JSON mode. Use for cover letters and prose outputs.</summary>
    public async Task<string> GenerateText(string taskKey, string prompt)
    {
        var content = await Chat(taskKey, prompt, jsonMode: false);

        // Strip any accidental JSON wrapping or think blocks
        content = Regex.Replace(content, "<think>[\\s\\S]*?</think>", "", RegexOptions.IgnoreCase);
        content = Regex.Replace(content, "^```[\\s\\S]*?```$", "", RegexOptions.Multiline);
        return content.Trim();
    }

    // ── Driver routing ─────────────────────────────────────────────────────────

    private async Task<string> Chat(string taskKey, string prompt, bool jsonMode, JsonSchemaSpec? schema = null, double? temperature = null)
    {
        var model = ResolveModel(taskKey);

        // Response cache (13.4): a hit skips the model call entirely. Keyed on the exact
        // prompt (incl. any schema signature) so it never returns a stale shape.
        var cachePrompt = schema != null ? prompt + "schema:" + schema.Name : prompt;
        if (temperature.HasValue) cachePrompt += $"|temperature={temperature.Value}";
        if (_cache != null)
        {
            var hit = await _cache.Get(Provider, model, jsonMode, cachePrompt);
            if (hit != null) return hit;
        }

        _logger.LogInformation("[AI] provider={Provider} task={Task} model={Model} json={Json} schema={Schema} prompt_len={Len}",
            Provider, taskKey, model, jsonMode, schema?.Name ?? "-", prompt.Length);

        var result = Provider.Equals("ollama", StringComparison.OrdinalIgnoreCase)
            ? await ChatOllama(model, prompt, jsonMode, schema, temperature)
            : await ChatOpenAiCompatible(model, prompt, jsonMode, temperature);

        if (_cache != null) await _cache.Set(Provider, model, jsonMode, cachePrompt, result);
        return result;
    }

    // ── Driver: native Ollama ──────────────────────────────────────────────────

    private async Task<string> ChatOllama(string model, string prompt, bool jsonMode, JsonSchemaSpec? schema = null, double? temperature = null)
    {
        var baseUrl = (_config["Ai:Ollama:BaseUrl"] ?? "http://localhost:11434").TrimEnd('/');

        var body = new JsonObject
        {
            ["model"] = model,
            ["messages"] = new JsonArray(new JsonObject { ["role"] = "user", ["content"] = prompt }),
            ["stream"] = false,
            ["options"] = new JsonObject
            {
                ["temperature"] = temperature ?? 0.1,
                ["num_predict"] = 2500,
            },
        };
        // Ollama enforces a JSON schema when `format` is a schema object; else plain JSON mode.
        if (schema != null) body["format"] = schema.ToOllamaFormat();
        else if (jsonMode) body["format"] = "json";

        using var res = await Client().PostAsync($"{baseUrl}/api/chat",
            new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json"));

        if (!res.IsSuccessStatusCode)
            throw new Exception($"Ollama error: {(int)res.StatusCode} {res.ReasonPhrase}");

        var data = JsonNode.Parse(await res.Content.ReadAsStringAsync());
        var content = data?["message"]?["content"]?.ToString();

        if (string.IsNullOrEmpty(content))
            throw new Exception($"AI returned empty response: {data?.ToJsonString()}");

        return content;
    }

    // ── Driver: OpenAI-compatible (NVIDIA NIM, Groq, OpenAI, ...) ─────────────

    private async Task<string> ChatOpenAiCompatible(string model, string prompt, bool jsonMode, double? temperature = null)
    {
        var section = $"Ai:{Provider}";
        var baseUrl = (_config[$"{section}:BaseUrl"]
            ?? throw new Exception($"Missing config {section}:BaseUrl")).TrimEnd('/');
        var apiKey = _config[$"{section}:ApiKey"];
        if (string.IsNullOrEmpty(apiKey))
            throw new Exception($"Missing config {section}:ApiKey — set env var Ai__{Provider}__ApiKey");

        // JSON output is enforced by the prompts + ParseJson repair rather than
        // response_format — not every hosted model (e.g. deepseek-r1 with its
        // <think> blocks) accepts response_format json_object.
        var body = new JsonObject
        {
            ["model"] = model,
            ["messages"] = new JsonArray(new JsonObject { ["role"] = "user", ["content"] = prompt }),
            ["stream"] = false,
            ["temperature"] = temperature ?? (jsonMode ? 0.2 : 0.7),
        };

        using var req = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl}/chat/completions")
        {
            Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json"),
        };
        req.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", apiKey);

        using var res = await Client().SendAsync(req);
        var bodyText = await res.Content.ReadAsStringAsync();

        if (!res.IsSuccessStatusCode)
        {
            string detail;
            try { detail = JsonNode.Parse(bodyText)?["error"]?["message"]?.ToString() ?? bodyText; }
            catch { detail = bodyText; }
            throw new Exception($"{Provider} AI error: {(int)res.StatusCode} {detail}");
        }

        var data = JsonNode.Parse(bodyText);
        var content = data?["choices"]?[0]?["message"]?["content"]?.ToString();

        if (string.IsNullOrEmpty(content))
            throw new Exception($"AI returned empty response: {bodyText}");

        return content;
    }

    // ── SSE helpers ───────────────────────────────────────────────────────────

    /// <summary>Set response headers for SSE and flush them.</summary>
    public async Task SetupSse(HttpResponse res)
    {
        res.Headers.ContentType = "text/event-stream";
        res.Headers.CacheControl = "no-cache";
        res.Headers.Connection = "keep-alive";
        await res.Body.FlushAsync();
    }

    /// <summary>Write one SSE event to the response.</summary>
    public async Task SseEvent(HttpResponse res, string eventName, object data)
    {
        var json = JsonSerializer.Serialize(data, Common.JsonUtil.Web);
        var payload = $"event: {eventName}\ndata: {json}\n\n";
        await res.WriteAsync(payload);
        await res.Body.FlushAsync();
    }

    // ── JSON repair — handles fences, <think> blocks, trailing commas ─────────

    public JsonNode ParseJson(string raw)
    {
        var text = raw.Trim();

        // Remove deepseek-r1 <think> blocks
        text = Regex.Replace(text, "<think>[\\s\\S]*?</think>", "", RegexOptions.IgnoreCase).Trim();

        // Remove markdown fences
        text = Regex.Replace(text, @"^```(?:json)?\s*", "", RegexOptions.IgnoreCase);
        text = Regex.Replace(text, @"\s*```$", "", RegexOptions.IgnoreCase).Trim();

        try { return JsonNode.Parse(text)!; }
        catch
        {
            // Try to extract first JSON object or array
            var match = Regex.Match(text, @"(\{[\s\S]*\}|\[[\s\S]*\])");
            if (match.Success)
            {
                try { return JsonNode.Parse(match.Value)!; }
                catch
                {
                    // Remove trailing commas before closing braces/brackets without corrupting
                    // valid English apostrophes (e.g. "candidate's", "don't") inside JSON strings.
                    var cleaned = Regex.Replace(match.Value, @",\s*([}\]])", "$1");
                    try { return JsonNode.Parse(cleaned)!; }
                    catch
                    {
                        _logger.LogWarning("[AI] JSON repair failed, returning raw string");
                        return new JsonObject { ["raw"] = text };
                    }
                }
            }
            return new JsonObject { ["raw"] = text };
        }
    }
}
