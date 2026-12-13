using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using ResumeAnalyzer.Api.Core;
using Xunit;

namespace ResumeAnalyzer.Api.Tests;

public class AiJsonRepairTests
{
    // ParseJson uses only the logger, so the HTTP factory / config / tier can be dummies.
    private static AiService NewService() =>
        new(httpFactory: new DummyHttpClientFactory(),
            config: new ConfigurationBuilder().Build(),
            tier: new ResumeAnalyzer.Api.Core.AiTier(),
            logger: NullLogger<AiService>.Instance);

    [Fact]
    public void ParsesPlainJsonObject()
    {
        var node = NewService().ParseJson("{\"score\": 8, \"ok\": true}");
        Assert.Equal(8, node!["score"]!.GetValue<int>());
        Assert.True(node["ok"]!.GetValue<bool>());
    }

    [Fact]
    public void StripsMarkdownFences()
    {
        var node = NewService().ParseJson("```json\n{\"a\": 1}\n```");
        Assert.Equal(1, node!["a"]!.GetValue<int>());
    }

    [Fact]
    public void StripsDeepseekThinkBlock()
    {
        var raw = "<think>the candidate has React...</think>\n{\"matchScore\": 72}";
        var node = NewService().ParseJson(raw);
        Assert.Equal(72, node!["matchScore"]!.GetValue<int>());
    }

    [Fact]
    public void RepairsTrailingCommas()
    {
        var node = NewService().ParseJson("{\"list\": [1, 2, 3,], \"x\": 5,}");
        Assert.Equal(5, node!["x"]!.GetValue<int>());
    }

    [Fact]
    public void RepairsTrailingCommas_PreservesApostrophesInStrings()
    {
        var raw = "{\"summary\": \"Candidate's skills don't include Rust\", \"score\": 78,}";
        var node = NewService().ParseJson(raw);
        Assert.Equal("Candidate's skills don't include Rust", node!["summary"]!.GetValue<string>());
        Assert.Equal(78, node["score"]!.GetValue<int>());
    }

    [Fact]
    public void ExtractsJsonEmbeddedInProse()
    {
        var raw = "Here is the result you asked for:\n{\"answer\": \"yes\"}\nHope that helps!";
        var node = NewService().ParseJson(raw);
        Assert.Equal("yes", node!["answer"]!.GetValue<string>());
    }

    [Fact]
    public void UnparseableInput_FallsBackToRaw()
    {
        var node = NewService().ParseJson("the model refused to answer");
        Assert.NotNull(node!["raw"]);
    }

    private sealed class DummyHttpClientFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }
}
