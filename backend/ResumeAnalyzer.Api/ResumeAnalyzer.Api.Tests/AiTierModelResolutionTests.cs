using System.Reflection;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using ResumeAnalyzer.Api.Core;
using Xunit;

namespace ResumeAnalyzer.Api.Tests;

/// <summary>
/// Verifies the AiTier routing: Premium requests pick Ai:{Provider}:PremiumModels when
/// configured, and always fall back to the standard model set otherwise.
/// </summary>
public class AiTierModelResolutionTests
{
    private static string Resolve(bool premium, string taskKey, Dictionary<string, string?> config)
    {
        var cfg = new ConfigurationBuilder().AddInMemoryCollection(config).Build();
        var svc = new AiService(new DummyFactory(), cfg, new AiTier { Premium = premium },
            NullLogger<AiService>.Instance);
        // ResolveModel is private — exercise it directly (it drives every AI call).
        var method = typeof(AiService).GetMethod("ResolveModel", BindingFlags.NonPublic | BindingFlags.Instance)!;
        return (string)method.Invoke(svc, new object[] { taskKey })!;
    }

    private static readonly Dictionary<string, string?> NvidiaConfig = new()
    {
        ["Ai:Provider"] = "nvidia",
        ["Ai:nvidia:Models:Parser"] = "meta/llama-3.1-8b-instruct",
        ["Ai:nvidia:PremiumModels:Parser"] = "meta/llama-3.3-70b-instruct",
        ["Ai:nvidia:Models:Question"] = "qwen/qwen2.5-coder-32b-instruct",
        // no PremiumModels:Question → premium must fall back to the standard model
    };

    [Fact]
    public void StandardTier_UsesStandardModel()
        => Assert.Equal("meta/llama-3.1-8b-instruct", Resolve(false, "Parser", NvidiaConfig));

    [Fact]
    public void PremiumTier_UsesPremiumModel_WhenConfigured()
        => Assert.Equal("meta/llama-3.3-70b-instruct", Resolve(true, "Parser", NvidiaConfig));

    [Fact]
    public void PremiumTier_FallsBackToStandard_WhenNoPremiumConfigured()
        => Assert.Equal("qwen/qwen2.5-coder-32b-instruct", Resolve(true, "Question", NvidiaConfig));

    [Fact]
    public void Ollama_HasNoPremiumModels_PremiumFallsBackToStandard()
    {
        var config = new Dictionary<string, string?>
        {
            ["Ai:Provider"] = "ollama",
            ["Ai:ollama:Models:Parser"] = "llama3",
        };
        Assert.Equal("llama3", Resolve(true, "Parser", config));
    }

    private sealed class DummyFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }
}
