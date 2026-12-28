using System.Text.Json.Nodes;
using ResumeAnalyzer.Api.Modules.Interview;
using Xunit;

namespace ResumeAnalyzer.Api.Tests;

public class InterviewQuestionNormalizationTests
{
    [Fact]
    public void GetQuestionText_FallsBackToQuestionText_WhenQuestionMissing()
    {
        var legacy = new JsonObject { ["questionText"] = "Explain how you scaled your Redis cache." };

        Assert.Equal("Explain how you scaled your Redis cache.", InterviewService.GetQuestionText(legacy));
    }

    [Fact]
    public void GetKeyPoints_FallsBackToEvaluationCriteria_WhenExpectedKeyPointsMissing()
    {
        var legacy = new JsonObject
        {
            ["evaluationCriteria"] = new JsonArray("Cache invalidation", "Eviction policy"),
        };

        var points = InterviewService.GetKeyPoints(legacy);

        Assert.Equal(new[] { "Cache invalidation", "Eviction policy" }, points);
    }

    [Fact]
    public void NormalizeQuestions_SyncsQuestionAndQuestionText_ForLegacyQuestionSet()
    {
        var source = new JsonArray
        {
            new JsonObject
            {
                ["category"] = "Architecture",
                ["difficulty"] = "HARD",
                ["questionText"] = "How did you handle idempotency in your payment webhook?",
                ["evaluationCriteria"] = new JsonArray("Idempotency key", "Transactional outbox"),
            },
        };

        var normalized = InterviewService.NormalizeQuestions(source, "technical");
        var q = Assert.IsType<JsonObject>(normalized[0]);

        Assert.Equal(1, q["id"]?.GetValue<int>());
        Assert.Equal("How did you handle idempotency in your payment webhook?", q["question"]?.ToString());
        Assert.Equal("How did you handle idempotency in your payment webhook?", q["questionText"]?.ToString());
        Assert.Equal("hard", q["difficulty"]?.ToString());
        Assert.Equal(2, (q["expectedKeyPoints"] as JsonArray)?.Count);
    }

    [Fact]
    public void NormalizeQuestions_CodingMode_EnforcesCodingFieldsAndFiltersTestCases()
    {
        var source = new JsonArray
        {
            new JsonObject
            {
                ["title"] = "Two Sum",
                ["difficulty"] = "easy",
                ["question"] = "Return indices of two numbers that add up to target.",
                ["starterCode"] = "function twoSum(nums, target) {\n  // TODO\n}",
                ["constraints"] = new JsonArray("2 <= nums.length <= 10^4"),
                ["expectedComplexity"] = "Time: O(n), Space: O(n)",
                ["testCases"] = new JsonArray
                {
                    new JsonObject { ["input"] = "nums=[2,7,11,15], target=9", ["expectedOutput"] = "[0,1]", ["explanation"] = "2 + 7 = 9" },
                    new JsonObject { ["input"] = "", ["expectedOutput"] = "" },
                },
                ["expectedKeyPoints"] = new JsonArray("Use a hash map for O(1) complement lookup"),
            },
        };

        var normalized = InterviewService.NormalizeQuestions(source, "coding", "python");
        var q = Assert.IsType<JsonObject>(normalized[0]);

        Assert.Equal("coding", q["category"]?.ToString());
        Assert.Equal("coding", q["type"]?.ToString());
        Assert.Equal("python", q["language"]?.ToString());
        Assert.Equal("Return indices of two numbers that add up to target.", q["questionText"]?.ToString());
        var cases = Assert.IsType<JsonArray>(q["testCases"]);
        Assert.Single(cases);
        Assert.Equal("[0,1]", cases[0]?["expectedOutput"]?.ToString());
    }

    [Theory]
    [InlineData("CODING", "coding")]
    [InlineData("system-design", "system-design")]
    [InlineData("unknown-mode", "technical")]
    [InlineData(null, "technical")]
    public void NormalizeMode_HandlesValidAndUnknownValues(string? input, string expected)
    {
        Assert.Equal(expected, InterviewService.NormalizeMode(input));
    }

    [Theory]
    [InlineData("CSharp", "csharp")]
    [InlineData("typescript", "typescript")]
    [InlineData("brainfuck", "javascript")]
    [InlineData(null, "javascript")]
    public void NormalizeLanguage_HandlesValidAndUnknownValues(string? input, string expected)
    {
        Assert.Equal(expected, InterviewService.NormalizeLanguage(input));
    }

    [Fact]
    public void ShuffleQuestionOptions_RemapsSingleAndMultiCorrectIndicesAccurately()
    {
        var q = new JsonObject
        {
            ["options"] = new JsonArray("Correct A", "Wrong B", "Correct C", "Wrong D"),
            ["correctOptionIndex"] = 0,
            ["correctOptionIndices"] = new JsonArray(0, 2),
        };

        // Deterministic reversal-like permutation via custom RNG: always pick index 0
        InterviewService.ShuffleQuestionOptions(q, _ => 0);

        var shuffled = Assert.IsType<JsonArray>(q["options"]);
        var indices = Assert.IsType<JsonArray>(q["correctOptionIndices"]);
        var correctTexts = indices.Select(n => shuffled[n!.GetValue<int>()]!.ToString()).OrderBy(x => x).ToList();

        Assert.Equal(new[] { "Correct A", "Correct C" }, correctTexts);
        Assert.Equal(indices[0]!.GetValue<int>(), q["correctOptionIndex"]!.GetValue<int>());
        Assert.NotEqual("Correct A", shuffled[0]!.ToString()); // moved off index 0
    }

    [Fact]
    public void ShuffleQuestionOptions_DeduplicatesIdenticalOptionsAndPreservesCorrectFlag()
    {
        var q = new JsonObject
        {
            ["options"] = new JsonArray("ngOnInit -> ngDoCheck", "ngOnInit → ngDoCheck", "ngAfterViewInit", "ngOnDestroy"),
            ["correctOptionIndex"] = 1,
            ["correctOptionIndices"] = new JsonArray(1),
        };

        InterviewService.ShuffleQuestionOptions(q, _ => 0);

        var shuffled = Assert.IsType<JsonArray>(q["options"]);
        var correctIdx = q["correctOptionIndex"]!.GetValue<int>();

        Assert.Equal(3, shuffled.Count);
        Assert.Equal("ngOnInit -> ngDoCheck", shuffled[correctIdx]!.ToString());
    }

    [Fact]
    public void ShuffleQuestionOptions_DowngradesMultiToSingle_WhenDuplicateCorrectOptionsCollapseToOne()
    {
        var q = new JsonObject
        {
            ["questionType"] = "multi",
            ["options"] = new JsonArray("Use AsNoTracking()", "use asnotracking()", "Disable indexes", "Load entire table"),
            ["correctOptionIndex"] = 0,
            ["correctOptionIndices"] = new JsonArray(0, 1),
        };

        InterviewService.ShuffleQuestionOptions(q, _ => 0);

        var shuffled = Assert.IsType<JsonArray>(q["options"]);
        var correctIndices = Assert.IsType<JsonArray>(q["correctOptionIndices"]);

        Assert.Equal(3, shuffled.Count);
        Assert.Single(correctIndices);
        Assert.Equal("single", q["questionType"]!.ToString());
        Assert.True(InterviewService.IsValidOptionSelection(shuffled, 2));
        Assert.False(InterviewService.IsValidOptionSelection(shuffled, 3));
    }

    [Fact]
    public void GradeObjectiveQuestion_ScoresSingleAndMultiAccurately()
    {
        var opts = new List<string> { "A", "B", "C", "D" };

        var (sRight, okRight, _) = InterviewService.GradeObjectiveQuestion("single", new() { 2 }, new() { 2 }, opts);
        Assert.Equal(10, sRight);
        Assert.True(okRight);

        var (sWrong, okWrong, _) = InterviewService.GradeObjectiveQuestion("single", new() { 1 }, new() { 2 }, opts);
        Assert.Equal(0, sWrong);
        Assert.False(okWrong);

        var (mExact, okExact, _) = InterviewService.GradeObjectiveQuestion("multi", new() { 3, 1 }, new() { 1, 3 }, opts);
        Assert.Equal(10, mExact);
        Assert.True(okExact);

        var (mPartial, okPartial, _) = InterviewService.GradeObjectiveQuestion("multi", new() { 1 }, new() { 1, 3 }, opts);
        Assert.Equal(5, mPartial);
        Assert.False(okPartial);

        var (mWrongPick, okWrongPick, _) = InterviewService.GradeObjectiveQuestion("multi", new() { 1, 2 }, new() { 1, 3 }, opts);
        Assert.Equal(0, mWrongPick);
        Assert.False(okWrongPick);

        var (timeoutScore, okTimeout, _) = InterviewService.GradeObjectiveQuestion("single", new(), new() { 0 }, opts);
        Assert.Equal(0, timeoutScore);
        Assert.False(okTimeout);
    }
}
