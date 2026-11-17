using System.Text.Json.Nodes;
using ResumeAnalyzer.Api.Core;
using Xunit;
using static ResumeAnalyzer.Api.Core.JsonSchemaSpec;

namespace ResumeAnalyzer.Api.Tests;

public class JsonSchemaSpecTests
{
    private static JsonSchemaSpec JdSkillsSpec() =>
        new JsonSchemaSpec { Name = "jdSkills" }
            .Require("skills", JKind.Array, new[] { "name", "evidence", "importance", "criticality" });

    [Fact]
    public void ValidObjectPasses()
    {
        var node = JsonNode.Parse("""
            { "skills": [ { "name": "React", "evidence": "3+ years React", "importance": "required", "criticality": "critical" } ] }
        """);
        Assert.True(JdSkillsSpec().IsValid(node));
    }

    [Fact]
    public void MissingRequiredKeyFails()
    {
        var node = JsonNode.Parse("""{ "notSkills": [] }""");
        var errors = JdSkillsSpec().Validate(node);
        Assert.Contains(errors, e => e.Contains("skills") && e.Contains("missing"));
    }

    [Fact]
    public void WrongTypeFails()
    {
        var node = JsonNode.Parse("""{ "skills": "should be an array" }""");
        var errors = JdSkillsSpec().Validate(node);
        Assert.Contains(errors, e => e.Contains("skills") && e.Contains("Array"));
    }

    [Fact]
    public void ArrayItemMissingKeyFails()
    {
        var node = JsonNode.Parse("""
            { "skills": [ { "name": "React", "evidence": "x", "importance": "required" } ] }
        """);
        var errors = JdSkillsSpec().Validate(node);
        Assert.Contains(errors, e => e.Contains("criticality") && e.Contains("missing"));
    }

    [Fact]
    public void NonObjectRootFails()
    {
        var node = JsonNode.Parse("[1,2,3]");
        Assert.False(JdSkillsSpec().IsValid(node));
    }

    [Fact]
    public void NumberAndBoolKindsChecked()
    {
        var spec = new JsonSchemaSpec()
            .Require("score", JKind.Number)
            .Require("ok", JKind.Bool);
        Assert.True(spec.IsValid(JsonNode.Parse("""{ "score": 8, "ok": true }""")));
        Assert.False(spec.IsValid(JsonNode.Parse("""{ "score": "eight", "ok": true }""")));
    }

    [Fact]
    public void ToOllamaFormatDeclaresTypeAndRequired()
    {
        var fmt = JdSkillsSpec().ToOllamaFormat();
        Assert.Equal("object", fmt["type"]!.GetValue<string>());
        Assert.NotNull(fmt["properties"]!["skills"]);
        Assert.Equal("array", fmt["properties"]!["skills"]!["type"]!.GetValue<string>());
        var required = (JsonArray)fmt["required"]!;
        Assert.Contains(required, n => n!.GetValue<string>() == "skills");
        // array item object carries its own required keys
        var itemRequired = (JsonArray)fmt["properties"]!["skills"]!["items"]!["required"]!;
        Assert.Contains(itemRequired, n => n!.GetValue<string>() == "criticality");
    }
}
