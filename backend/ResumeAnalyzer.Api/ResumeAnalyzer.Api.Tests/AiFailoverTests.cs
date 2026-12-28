using System.Net;
using System.Text;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using ResumeAnalyzer.Api.Core;
using Xunit;

namespace ResumeAnalyzer.Api.Tests;

public class AiFailoverTests
{
    private static Dictionary<string, string?> BaseCloudConfig(string? groqKey = "groq-test-key", string? orKey = "or-test-key") => new()
    {
        ["Ai:Provider"] = "gemini",
        ["Ai:FallbackProviders"] = "groq,openrouter",
        ["Ai:CooldownSeconds"] = "120",
        ["Ai:Gemini:BaseUrl"] = "https://gemini.test/v1",
        ["Ai:Gemini:ApiKey"] = "gemini-test-key",
        ["Ai:Gemini:Models:Reasoner"] = "gemini-3.5-flash-lite",
        ["Ai:Groq:BaseUrl"] = "https://groq.test/v1",
        ["Ai:Groq:ApiKey"] = groqKey,
        ["Ai:Groq:Models:Reasoner"] = "llama-3.3-70b-versatile",
        ["Ai:OpenRouter:BaseUrl"] = "https://openrouter.test/v1",
        ["Ai:OpenRouter:ApiKey"] = orKey,
        ["Ai:OpenRouter:Models:Reasoner"] = "openrouter/free",
    };

    private static HttpResponseMessage OkChatJson(string content) => new(HttpStatusCode.OK)
    {
        Content = new StringContent(
            $"{{\"choices\":[{{\"message\":{{\"content\":{System.Text.Json.JsonSerializer.Serialize(content)}}}}}]}}",
            Encoding.UTF8,
            "application/json"),
    };

    private sealed class StubHandler : HttpMessageHandler
    {
        private readonly Func<HttpRequestMessage, CancellationToken, HttpResponseMessage> _responder;
        public List<string> RequestedHosts { get; } = new();
        public List<HttpRequestMessage> Requests { get; } = new();

        public StubHandler(Func<HttpRequestMessage, CancellationToken, HttpResponseMessage> responder)
            => _responder = responder;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            RequestedHosts.Add(request.RequestUri!.Host);
            Requests.Add(request);
            return Task.FromResult(_responder(request, cancellationToken));
        }
    }

    private sealed class StubFactory : IHttpClientFactory
    {
        private readonly HttpMessageHandler _handler;
        public StubFactory(HttpMessageHandler handler) => _handler = handler;
        public HttpClient CreateClient(string name) => new(_handler, disposeHandler: false);
    }

    [Fact]
    public async Task Primary429_TripsCooldownAndFailsOverToGroq_NextCallSkipsPrimary()
    {
        var now = DateTimeOffset.UtcNow;
        var breaker = new AiProviderCircuitBreaker(() => now);
        var handler = new StubHandler((req, _) => req.RequestUri!.Host switch
        {
            "gemini.test" => new HttpResponseMessage(HttpStatusCode.TooManyRequests)
            {
                Content = new StringContent("{\"error\":{\"message\":\"quota exceeded\"}}"),
            },
            "groq.test" => OkChatJson("{\"ok\":true,\"via\":\"groq\"}"),
            _ => new HttpResponseMessage(HttpStatusCode.InternalServerError),
        });

        var cfg = new ConfigurationBuilder().AddInMemoryCollection(BaseCloudConfig()).Build();
        var ai = new AiService(new StubFactory(handler), cfg, new AiTier(), NullLogger<AiService>.Instance, circuitBreaker: breaker);

        // Call 1: tries gemini (429) → fails over to groq (200)
        var res1 = await ai.Generate("Reasoner", "test prompt 1");
        Assert.Equal("groq", res1["via"]?.ToString());
        Assert.Equal(new[] { "gemini.test", "groq.test" }, handler.RequestedHosts);
        Assert.True(breaker.IsOpen("gemini"));

        // Call 2 within 2-min cooldown: skips gemini completely and goes straight to groq
        handler.RequestedHosts.Clear();
        var res2 = await ai.Generate("Reasoner", "test prompt 2");
        Assert.Equal("groq", res2["via"]?.ToString());
        Assert.Equal(new[] { "groq.test" }, handler.RequestedHosts);

        // After 121 seconds cooldown expires: gemini is healthy again
        now = now.AddSeconds(121);
        Assert.False(breaker.IsOpen("gemini"));
    }

    [Fact]
    public async Task MultiHopFailover_Gemini503_Groq429_ReachesOpenRouterWithHeaders()
    {
        var breaker = new AiProviderCircuitBreaker();
        var handler = new StubHandler((req, _) => req.RequestUri!.Host switch
        {
            "gemini.test" => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable),
            "groq.test" => new HttpResponseMessage(HttpStatusCode.TooManyRequests),
            "openrouter.test" => OkChatJson("{\"via\":\"openrouter\"}"),
            _ => new HttpResponseMessage(HttpStatusCode.InternalServerError),
        });

        var cfg = new ConfigurationBuilder().AddInMemoryCollection(BaseCloudConfig()).Build();
        var ai = new AiService(new StubFactory(handler), cfg, new AiTier(), NullLogger<AiService>.Instance, circuitBreaker: breaker);

        var res = await ai.Generate("Reasoner", "multi-hop prompt");
        Assert.Equal("openrouter", res["via"]?.ToString());
        Assert.Equal(new[] { "gemini.test", "groq.test", "openrouter.test" }, handler.RequestedHosts);

        var orReq = handler.Requests.Last();
        Assert.True(orReq.Headers.Contains("HTTP-Referer"));
        Assert.True(orReq.Headers.Contains("X-Title"));
    }

    [Fact]
    public async Task MissingFallbackApiKey_IsSkippedGracefully()
    {
        var breaker = new AiProviderCircuitBreaker();
        var handler = new StubHandler((req, _) => req.RequestUri!.Host switch
        {
            "gemini.test" => new HttpResponseMessage(HttpStatusCode.TooManyRequests),
            "openrouter.test" => OkChatJson("{\"via\":\"openrouter\"}"),
            _ => throw new InvalidOperationException($"Unexpected call to {req.RequestUri!.Host}"),
        });

        // Groq API key intentionally empty — must skip Groq and jump straight to OpenRouter
        var cfg = new ConfigurationBuilder().AddInMemoryCollection(BaseCloudConfig(groqKey: "")).Build();
        var ai = new AiService(new StubFactory(handler), cfg, new AiTier(), NullLogger<AiService>.Instance, circuitBreaker: breaker);

        var res = await ai.Generate("Reasoner", "skip unconfigured fallback");
        Assert.Equal("openrouter", res["via"]?.ToString());
        Assert.Equal(new[] { "gemini.test", "openrouter.test" }, handler.RequestedHosts);
    }

    [Fact]
    public async Task UserCancellation_DoesNotFailOverOrTripCircuitBreaker()
    {
        var breaker = new AiProviderCircuitBreaker();
        var handler = new StubHandler((_, ct) =>
        {
            ct.ThrowIfCancellationRequested();
            return OkChatJson("{\"ok\":true}");
        });

        var cfg = new ConfigurationBuilder().AddInMemoryCollection(BaseCloudConfig()).Build();
        var ai = new AiService(new StubFactory(handler), cfg, new AiTier(), NullLogger<AiService>.Instance, circuitBreaker: breaker);

        using var cts = new CancellationTokenSource();
        cts.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            ai.Generate("Reasoner", "cancelled prompt", ct: cts.Token));
        Assert.Empty(handler.RequestedHosts);
        Assert.False(breaker.IsOpen("gemini"));
    }

    [Fact]
    public void CircuitBreaker_OrdersHealthyFirst_AndKeepsCoolingProvidersAsLastResort()
    {
        var now = DateTimeOffset.UtcNow;
        var breaker = new AiProviderCircuitBreaker(() => now);
        breaker.Trip("gemini", TimeSpan.FromMinutes(2));

        var ordered = breaker.OrderCandidates(new[] { "gemini", "groq", "openrouter" });
        Assert.Equal(new[] { "groq", "openrouter", "gemini" }, ordered);
    }

    [Fact]
    public async Task AllProvidersExhausted_ThrowsFriendly503ApiException()
    {
        var breaker = new AiProviderCircuitBreaker();
        var handler = new StubHandler((_, _) => new HttpResponseMessage(HttpStatusCode.TooManyRequests)
        {
            Content = new StringContent("{\"error\":{\"message\":\"rate limit\"}}"),
        });

        var cfg = new ConfigurationBuilder().AddInMemoryCollection(BaseCloudConfig()).Build();
        var ai = new AiService(new StubFactory(handler), cfg, new AiTier(), NullLogger<AiService>.Instance, circuitBreaker: breaker);

        var ex = await Assert.ThrowsAsync<ResumeAnalyzer.Api.Common.ApiException>(() =>
            ai.Generate("Reasoner", "exhausted prompt"));

        Assert.Equal(503, ex.StatusCode);
        Assert.Contains("high AI demand", ex.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(new[] { "gemini.test", "groq.test", "openrouter.test" }, handler.RequestedHosts);
    }
}
