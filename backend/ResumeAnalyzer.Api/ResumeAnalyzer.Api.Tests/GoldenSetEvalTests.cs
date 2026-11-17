using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using ResumeAnalyzer.Api.Core;
using Xunit;
using static ResumeAnalyzer.Api.Core.JsonSchemaSpec;

namespace ResumeAnalyzer.Api.Tests;

/// <summary>
/// Phase 13.4 — golden-set eval harness for AI OUTPUT HANDLING. Each case is a real-world
/// shape a local model has produced (fences, deepseek &lt;think&gt; blocks, trailing commas,
/// prose preambles) paired with the schema its caller enforces. It asserts that
/// ParseJson → schema.Validate accepts good output and rejects malformed output — the
/// regression net for the fragile JSON pipeline. Deterministic; no Ollama required.
/// </summary>
public class GoldenSetEvalTests
{
    private sealed class DummyHttpClientFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new();
    }

    private static AiService Ai() => new(
        new DummyHttpClientFactory(),
        new ConfigurationBuilder().Build(),
        new AiTier(),
        NullLogger<AiService>.Instance);

    private static JsonSchemaSpec JobMatch() =>
        new JsonSchemaSpec { Name = "jobMatch" }
            .Require("matchScore", JKind.Number)
            .Require("matchedSkills", JKind.Array)
            .Require("missingSkills", JKind.Array)
            .Require("summary", JKind.String);

    private static JsonSchemaSpec JdSkills() =>
        new JsonSchemaSpec { Name = "jdSkills" }
            .Require("skills", JKind.Array, new[] { "name", "evidence", "importance", "criticality" });

    public static IEnumerable<object[]> Cases()
    {
        yield return new object[]
        {
            "clean job match", JobMatch(), true,
            """{ "matchScore": 72, "matchedSkills": ["React"], "missingSkills": ["AWS"], "summary": "Good fit." }"""
        };
        yield return new object[]
        {
            "fenced job match", JobMatch(), true,
            "```json\n{ \"matchScore\": 40, \"matchedSkills\": [], \"missingSkills\": [\"Go\"], \"summary\": \"Weak.\" }\n```"
        };
        yield return new object[]
        {
            "deepseek think block", JobMatch(), true,
            "<think>let me reason about the overlap here...</think>\n{ \"matchScore\": 88, \"matchedSkills\": [\"K8s\"], \"missingSkills\": [], \"summary\": \"Strong.\" }"
        };
        yield return new object[]
        {
            "trailing comma", JobMatch(), true,
            "{ \"matchScore\": 55, \"matchedSkills\": [\"CSS\",], \"missingSkills\": [\"AWS\",], \"summary\": \"Partial.\", }"
        };
        yield return new object[]
        {
            "prose preamble then json", JobMatch(), true,
            "Here is the analysis you asked for:\n{ \"matchScore\": 63, \"matchedSkills\": [\"TS\"], \"missingSkills\": [\"GraphQL\"], \"summary\": \"OK.\" }"
        };
        yield return new object[]
        {
            "jd skills well-formed", JdSkills(), true,
            """{ "skills": [ { "name": "AWS", "evidence": "deploy to AWS", "importance": "required", "criticality": "high" } ] }"""
        };
        // ── Negative cases: the harness must FLAG these as non-conforming ──────
        yield return new object[]
        {
            "job match missing summary", JobMatch(), false,
            """{ "matchScore": 50, "matchedSkills": [], "missingSkills": [] }"""
        };
        yield return new object[]
        {
            "jd skill item missing criticality", JdSkills(), false,
            """{ "skills": [ { "name": "AWS", "evidence": "x", "importance": "required" } ] }"""
        };
        yield return new object[]
        {
            "matchScore wrong type", JobMatch(), false,
            """{ "matchScore": "high", "matchedSkills": [], "missingSkills": [], "summary": "x" }"""
        };
    }

    [Theory]
    [MemberData(nameof(Cases))]
    public void OutputHandlingMatchesGolden(string name, JsonSchemaSpec spec, bool expectValid, string raw)
    {
        var node = Ai().ParseJson(raw);
        var errors = spec.Validate(node);
        Assert.True(
            expectValid == (errors.Count == 0),
            $"[{name}] expected valid={expectValid} but got errors: {string.Join("; ", errors)}");
    }
}
