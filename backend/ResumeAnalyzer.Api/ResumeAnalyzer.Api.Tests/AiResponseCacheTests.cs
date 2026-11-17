using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using ResumeAnalyzer.Api.Core;
using ResumeAnalyzer.Api.Core.Rag;
using Xunit;

namespace ResumeAnalyzer.Api.Tests;

public class AiResponseCacheTests
{
    private sealed class DummyHttpClientFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }

    // Semantic tier stays off in these tests, so the embedder is never actually called.
    private static AiResponseCache NewCache(params (string, string)[] settings)
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(settings.Select(s => new KeyValuePair<string, string?>(s.Item1, s.Item2)))
            .Build();
        var embed = new EmbeddingService(new DummyHttpClientFactory(), config, NullLogger<EmbeddingService>.Instance);
        return new AiResponseCache(new MemoryCache(new MemoryCacheOptions()), embed, config, NullLogger<AiResponseCache>.Instance);
    }

    [Fact]
    public async Task SetThenGetReturnsCompletion()
    {
        var cache = NewCache();
        await cache.Set("ollama", "llama3", true, "the prompt", "the answer");
        Assert.Equal("the answer", await cache.Get("ollama", "llama3", true, "the prompt"));
    }

    [Fact]
    public async Task MissReturnsNull()
    {
        var cache = NewCache();
        Assert.Null(await cache.Get("ollama", "llama3", true, "never stored"));
    }

    [Fact]
    public async Task WhitespaceNormalizedPromptsShareAnEntry()
    {
        var cache = NewCache();
        await cache.Set("ollama", "llama3", true, "hello   world\n\nfoo", "answer");
        // Different whitespace, same tokens → same cache key.
        Assert.Equal("answer", await cache.Get("ollama", "llama3", true, "hello world foo"));
    }

    [Fact]
    public async Task DifferentModelIsADifferentBucket()
    {
        var cache = NewCache();
        await cache.Set("ollama", "llama3", true, "prompt", "answer");
        Assert.Null(await cache.Get("ollama", "qwen2.5-coder:7b", true, "prompt"));
    }

    [Fact]
    public async Task JsonModeIsPartOfTheKey()
    {
        var cache = NewCache();
        await cache.Set("ollama", "llama3", true, "prompt", "json-answer");
        Assert.Null(await cache.Get("ollama", "llama3", false, "prompt"));
    }

    [Fact]
    public async Task DisabledCacheNeverStoresOrHits()
    {
        var cache = NewCache(("Ai:Cache:Enabled", "false"));
        await cache.Set("ollama", "llama3", true, "prompt", "answer");
        Assert.Null(await cache.Get("ollama", "llama3", true, "prompt"));
    }

    [Fact]
    public void NormalizeCollapsesWhitespace()
    {
        Assert.Equal("a b c", AiResponseCache.Normalize("  a\t b\n\n  c "));
    }

    [Fact]
    public void CosineIsOneForIdenticalVectors()
    {
        var v = new[] { 0.1f, 0.2f, 0.3f };
        Assert.True(AiResponseCache.Cosine(v, v) > 0.999);
        Assert.Equal(0, AiResponseCache.Cosine(v, System.Array.Empty<float>()));
    }
}
