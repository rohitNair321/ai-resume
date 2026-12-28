using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ResumeAnalyzer.Api.Common;

namespace ResumeAnalyzer.Api.Core;

/// <summary>
/// Provider-routed LLM client with multi-provider auto-failover + SSE helpers.
///
/// `Ai:Provider` selects the primary driver, and optional `Ai:FallbackProviders`
/// (comma-separated, e.g. "groq,openrouter") defines the ordered failover chain:
///   - "ollama"        → native Ollama /api/chat protocol (local dev default)
///   - anything else   → OpenAI-compatible /chat/completions using the config
///                       section Ai:{Provider} (e.g. "gemini" → Ai:Gemini,
///                       "groq" → Ai:Groq, "openrouter" → Ai:OpenRouter).
///
/// On transient 429/503/5xx/timeout errors, the failing provider is placed on a
/// 2-minute circuit-breaker cooldown and the call transparently fails over to the
/// next configured provider.
/// </summary>
public class AiService
{
    private readonly IHttpClientFactory _httpFactory;
    private readonly IConfiguration _config;
    private readonly AiTier _tier;
    private readonly ILogger<AiService> _logger;
    private readonly AiResponseCache? _cache;
    private readonly IHttpContextAccessor? _httpContextAccessor;
    private readonly AiProviderCircuitBreaker _circuitBreaker;

    // Optional dependencies allow unit tests to construct AiService directly.
    public AiService(
        IHttpClientFactory httpFactory,
        IConfiguration config,
        AiTier tier,
        ILogger<AiService> logger,
        AiResponseCache? cache = null,
        IHttpContextAccessor? httpContextAccessor = null,
        AiProviderCircuitBreaker? circuitBreaker = null)
    {
        _httpFactory = httpFactory;
        _config = config;
        _tier = tier;
        _logger = logger;
        _cache = cache;
        _httpContextAccessor = httpContextAccessor;
        _circuitBreaker = circuitBreaker ?? new AiProviderCircuitBreaker();
    }

    private CancellationToken ResolveCt(CancellationToken ct)
        => ct.CanBeCanceled ? ct : (_httpContextAccessor?.HttpContext?.RequestAborted ?? CancellationToken.None);

    private string Provider => (_config["Ai:Provider"] ?? "ollama").Trim();

    private TimeSpan CooldownDuration
    {
        get
        {
            var seconds = _config.GetValue<int?>("Ai:CooldownSeconds") ?? 120;
            return TimeSpan.FromSeconds(Math.Clamp(seconds, 5, 1800));
        }
    }

    private IReadOnlyList<string> BuildProviderChain()
    {
        var chain = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        void Add(string? p)
        {
            var trimmed = (p ?? "").Trim();
            if (trimmed.Length > 0 && seen.Add(trimmed)) chain.Add(trimmed);
        }

        Add(Provider);

        var fallbacks = _config["Ai:FallbackProviders"];
        if (!string.IsNullOrWhiteSpace(fallbacks))
        {
            foreach (var fb in fallbacks.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                Add(fb);
        }

        return chain;
    }

    private bool HasCredentials(string provider)
    {
        if (provider.Equals("ollama", StringComparison.OrdinalIgnoreCase)) return true;
        return !string.IsNullOrWhiteSpace(_config[$"Ai:{provider}:ApiKey"]);
    }

    private string ResolveModel(string taskKey) => ResolveModelFor(Provider, taskKey);

    private string ResolveModelFor(string provider, string taskKey)
    {
        // Premium-plan requests use the premium model set when one is configured
        // for this provider+task; otherwise everyone falls back to the standard model.
        if (_tier.Premium)
        {
            var premium = _config[$"Ai:{provider}:PremiumModels:{taskKey}"];
            if (!string.IsNullOrWhiteSpace(premium)) return premium;
        }
        return _config[$"Ai:{provider}:Models:{taskKey}"]
               ?? taskKey; // fallback: treat the argument as a literal model name
    }

    private HttpClient Client(string provider)
    {
        var client = _httpFactory.CreateClient("ai");
        var defaultSeconds = provider.Equals("ollama", StringComparison.OrdinalIgnoreCase) ? 300 : 90;
        var timeoutSeconds = _config.GetValue<int?>("Ai:TimeoutSeconds") ?? defaultSeconds;
        client.Timeout = TimeSpan.FromSeconds(Math.Clamp(timeoutSeconds, 15, 600));
        return client;
    }

    // ── Public API (unchanged shape — all module services depend on it) ───────

    public async Task<JsonNode> Generate(string taskKey, string prompt, double? temperature = null, CancellationToken ct = default)
    {
        var raw = await Chat(taskKey, prompt, jsonMode: true, temperature: temperature, ct: ct);
        return ParseJson(raw);
    }

    /// <summary>
    /// Schema-enforced JSON (Phase 13.4). Passes the schema to the model where the driver
    /// supports it (Ollama `format`), validates the parsed result against <paramref name="spec"/>,
    /// and does ONE corrective retry (feeding the validation errors back) before returning the
    /// best-effort result. Callers get output that conforms far more reliably than prompt-only JSON.
    /// </summary>
    public async Task<JsonNode> GenerateSchema(string taskKey, string prompt, JsonSchemaSpec spec, double? temperature = null, CancellationToken ct = default)
    {
        var raw = await Chat(taskKey, prompt, jsonMode: true, schema: spec, temperature: temperature, ct: ct);
        var node = ParseJson(raw);
        var errors = spec.Validate(node);
        if (errors.Count == 0) return node;

        _logger.LogInformation("[AI] schema mismatch ({Count} errors) — retrying once", errors.Count);
        var retryPrompt = prompt +
            "\n\nYour previous JSON did not match the required schema. Fix these problems and return ONLY valid JSON:\n- " +
            string.Join("\n- ", errors.Take(8));
        var raw2 = await Chat(taskKey, retryPrompt, jsonMode: true, schema: spec, temperature: temperature, ct: ct);
        var node2 = ParseJson(raw2);
        return spec.IsValid(node2) ? node2 : node;   // fall back to the first attempt if still invalid
    }

    /// <summary>Free-form text — no JSON mode. Use for cover letters and prose outputs.</summary>
    public async Task<string> GenerateText(string taskKey, string prompt, CancellationToken ct = default)
    {
        var content = await Chat(taskKey, prompt, jsonMode: false, ct: ct);

        // Strip any accidental JSON wrapping or think blocks
        content = Regex.Replace(content, "<think>[\\s\\S]*?</think>", "", RegexOptions.IgnoreCase);
        content = Regex.Replace(content, "^```[\\s\\S]*?```$", "", RegexOptions.Multiline);
        return content.Trim();
    }

    // ── Driver routing with circuit-breaker failover ───────────────────────────

    private sealed class AiProviderTransientException : Exception
    {
        public AiProviderTransientException(string message, Exception? inner = null) : base(message, inner) { }
    }

    private async Task<string> Chat(string taskKey, string prompt, bool jsonMode, JsonSchemaSpec? schema = null, double? temperature = null, CancellationToken ct = default)
    {
        var token = ResolveCt(ct);
        token.ThrowIfCancellationRequested();

        var configuredChain = BuildProviderChain();
        var usableChain = configuredChain.Where(HasCredentials).ToList();
        if (usableChain.Count == 0)
        {
            var primary = configuredChain.FirstOrDefault() ?? Provider;
            throw new Exception($"Missing config Ai:{primary}:ApiKey — set env var Ai__{primary}__ApiKey");
        }

        var orderedCandidates = _circuitBreaker.OrderCandidates(usableChain);
        var cachePrompt = schema != null ? prompt + " schema:" + schema.Name : prompt;
        if (temperature.HasValue) cachePrompt += $"|temperature={temperature.Value}";

        // Check response cache across healthy candidates first so a cached answer skips all HTTP calls.
        if (_cache != null)
        {
            foreach (var candidate in orderedCandidates)
            {
                var candidateModel = ResolveModelFor(candidate, taskKey);
                var hit = await _cache.Get(candidate, candidateModel, jsonMode, cachePrompt);
                if (hit != null) return hit;
            }
        }

        Exception? lastError = null;
        for (var i = 0; i < orderedCandidates.Count; i++)
        {
            token.ThrowIfCancellationRequested();
            var provider = orderedCandidates[i];
            var model = ResolveModelFor(provider, taskKey);

            _logger.LogInformation("[AI] provider={Provider} task={Task} model={Model} json={Json} schema={Schema} prompt_len={Len}",
                provider, taskKey, model, jsonMode, schema?.Name ?? "-", prompt.Length);

            try
            {
                var result = provider.Equals("ollama", StringComparison.OrdinalIgnoreCase)
                    ? await ChatOllama(provider, model, prompt, jsonMode, schema, temperature, token)
                    : await ChatOpenAiCompatible(provider, model, prompt, jsonMode, temperature, token);

                _circuitBreaker.Reset(provider);
                if (_cache != null) await _cache.Set(provider, model, jsonMode, cachePrompt, result);
                return result;
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested)
            {
                // User disconnected / cancelled request — abort immediately, do NOT failover or trip breaker.
                throw;
            }
            catch (Exception ex) when (ex is AiProviderTransientException or HttpRequestException or TaskCanceledException)
            {
                lastError = ex;
                _circuitBreaker.Trip(provider, CooldownDuration);
                var hasNext = i < orderedCandidates.Count - 1;
                if (hasNext)
                {
                    _logger.LogWarning(
                        "[AI] provider={Provider} transient failure ({Msg}) — tripped {Sec}s cooldown, failing over to {Next}",
                        provider, ex.Message, (int)CooldownDuration.TotalSeconds, orderedCandidates[i + 1]);
                }
                else
                {
                    _logger.LogError(
                        "[AI] provider={Provider} failed ({Msg}) — no remaining healthy fallback providers",
                        provider, ex.Message);
                }
            }
        }

        _logger.LogError(lastError, "[AI] All configured AI providers failed or are rate-limited");
        throw new ApiException(
            503,
            "PrepAI is experiencing high AI demand right now — please wait 1–2 minutes and try again.",
            "Service Unavailable");
    }

    // ── Driver: native Ollama ──────────────────────────────────────────────────

    private async Task<string> ChatOllama(string provider, string model, string prompt, bool jsonMode, JsonSchemaSpec? schema = null, double? temperature = null, CancellationToken ct = default)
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
                ["num_predict"] = 4096,
            },
        };
        // Ollama enforces a JSON schema when `format` is a schema object; else plain JSON mode.
        if (schema != null) body["format"] = schema.ToOllamaFormat();
        else if (jsonMode) body["format"] = "json";

        using var res = await Client(provider).PostAsync($"{baseUrl}/api/chat",
            new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json"), ct);

        if (!res.IsSuccessStatusCode)
        {
            var msg = $"Ollama error: {(int)res.StatusCode} {res.ReasonPhrase}";
            if (AiProviderCircuitBreaker.IsFailoverStatusCode(res.StatusCode))
                throw new AiProviderTransientException(msg);
            throw new Exception(msg);
        }

        var data = JsonNode.Parse(await res.Content.ReadAsStringAsync(ct));
        var content = data?["message"]?["content"]?.ToString();

        if (string.IsNullOrEmpty(content))
            throw new AiProviderTransientException($"AI returned empty response: {data?.ToJsonString()}");

        return content;
    }

    // ── Driver: OpenAI-compatible (Gemini, Groq, OpenRouter, OpenAI, ...) ─────

    private async Task<string> ChatOpenAiCompatible(string provider, string model, string prompt, bool jsonMode, double? temperature = null, CancellationToken ct = default)
    {
        var section = $"Ai:{provider}";
        var baseUrl = (_config[$"{section}:BaseUrl"]
            ?? throw new Exception($"Missing config {section}:BaseUrl")).TrimEnd('/');
        var apiKey = _config[$"{section}:ApiKey"];
        if (string.IsNullOrEmpty(apiKey))
            throw new Exception($"Missing config {section}:ApiKey — set env var Ai__{provider}__ApiKey");

        // JSON output is enforced by the prompts + ParseJson repair rather than
        // response_format — not every hosted model accepts response_format json_object.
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

        if (provider.Equals("openrouter", StringComparison.OrdinalIgnoreCase))
        {
            var referer = _config["App:FrontendUrl"] ?? "https://prepai-frontend-ov57.onrender.com";
            req.Headers.TryAddWithoutValidation("HTTP-Referer", referer);
            req.Headers.TryAddWithoutValidation("X-Title", "PrepAI Studio");
        }

        using var res = await Client(provider).SendAsync(req, ct);
        var bodyText = await res.Content.ReadAsStringAsync(ct);

        if (!res.IsSuccessStatusCode)
        {
            string detail;
            try { detail = JsonNode.Parse(bodyText)?["error"]?["message"]?.ToString() ?? bodyText; }
            catch { detail = bodyText; }
            var msg = $"{provider} AI error: {(int)res.StatusCode} {detail}";
            if (AiProviderCircuitBreaker.IsFailoverStatusCode(res.StatusCode))
                throw new AiProviderTransientException(msg);
            throw new Exception(msg);
        }

        var data = JsonNode.Parse(bodyText);
        var content = data?["choices"]?[0]?["message"]?["content"]?.ToString();

        if (string.IsNullOrEmpty(content))
            throw new AiProviderTransientException($"{provider} AI returned empty response");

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
