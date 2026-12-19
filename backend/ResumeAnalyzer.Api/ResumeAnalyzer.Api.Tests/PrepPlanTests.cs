using System.Text.Json.Nodes;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Modules.Career;
using Xunit;

namespace ResumeAnalyzer.Api.Tests;

public class PrepPlanTests
{
    [Theory]
    [InlineData(0, "intern", "Foundational")]
    [InlineData(1, "junior", "Foundational")]
    [InlineData(3, "mid", "Mid-Level")]
    [InlineData(7, "senior", "Senior")]
    [InlineData(12, "lead", "Lead / Staff")]
    public void BuildExperienceCalibration_MatchesExpectedTier(int years, string seniority, string expectedPrefix)
    {
        var (tier, guidance) = CareerService.BuildExperienceCalibration(years, seniority);
        Assert.StartsWith(expectedPrefix, tier);
        Assert.False(string.IsNullOrWhiteSpace(guidance));
    }

    [Fact]
    public void NormalizePrepPlanWeek_PadsShortOutputToFiveSessionsAndPreservesStudyGuide()
    {
        var raw = JsonNode.Parse("""
            [
              {
                "day": 1,
                "topic": "Angular Lifecycle Hooks",
                "subtopics": ["ngOnInit", "ngOnChanges", "ngOnDestroy"],
                "goal": "Explain exact hook order.",
                "estimatedMinutes": 60,
                "studyGuide": { "overview": "Cached guide" }
              }
            ]
            """);

        var week = CareerService.NormalizePrepPlanWeek(raw, weekNumber: 1, new List<string> { "Angular", ".NET 8", "SQL" });

        Assert.Equal(5, week.Count);
        Assert.Equal("Angular Lifecycle Hooks", week[0]!["topic"]!.ToString());
        Assert.Equal("Cached guide", week[0]!["studyGuide"]!["overview"]!.ToString());
        Assert.Equal(5, week[4]!["day"]!.GetValue<int>());
        Assert.Equal(60, week[4]!["estimatedMinutes"]!.GetValue<int>());
    }

    [Fact]
    public void NormalizePrepPlanWeek_ClampsUnreasonableDurations()
    {
        var raw = JsonNode.Parse("""
            [
              { "topic": "DI Internals", "estimatedMinutes": 500 },
              { "topic": "Signals", "estimatedMinutes": 5 }
            ]
            """);

        var week = CareerService.NormalizePrepPlanWeek(raw, weekNumber: 2, new List<string> { "Angular" });

        Assert.Equal(120, week[0]!["estimatedMinutes"]!.GetValue<int>());
        Assert.Equal(30, week[1]!["estimatedMinutes"]!.GetValue<int>());
    }

    [Fact]
    public void ShuffleQuizQuestions_PreservesCorrectAnswerTextAfterShuffling()
    {
        var raw = JsonNode.Parse("""
            [
              {
                "question": "When does ngOnInit run?",
                "options": ["After first ngOnChanges", "Before constructor", "On component destroy", "Every scroll event"],
                "correctIndex": 0,
                "explanation": "ngOnInit runs once after the first ngOnChanges."
              }
            ]
            """);

        var quiz = CareerService.ShuffleQuizQuestions(raw);
        Assert.Single(quiz);
        var q = quiz[0]!.AsObject();
        var opts = q["options"]!.AsArray().Select(n => n!.ToString()).ToList();
        var correctIdx = q["correctIndex"]!.GetValue<int>();

        Assert.Equal(4, opts.Count);
        Assert.Equal("After first ngOnChanges", opts[correctIdx]);
    }

    [Fact]
    public void ShuffleQuizQuestions_HandlesTenQuestionsUpToLimit()
    {
        var arr = new JsonArray();
        for (var i = 1; i <= 12; i++)
        {
            arr.Add(new JsonObject
            {
                ["question"] = $"Question {i}",
                ["options"] = new JsonArray($"Correct {i}", "Wrong B", "Wrong C", "Wrong D"),
                ["correctIndex"] = 0,
                ["explanation"] = $"Explanation {i}",
            });
        }

        var quiz = CareerService.ShuffleQuizQuestions(arr, maxQuestions: 10);

        Assert.Equal(10, quiz.Count);
        for (var i = 0; i < 10; i++)
        {
            var q = quiz[i]!.AsObject();
            var idx = q["correctIndex"]!.GetValue<int>();
            Assert.Equal($"Correct {i + 1}", q["options"]!.AsArray()[idx]!.ToString());
        }
    }

    [Fact]
    public void AppendQuizAttempt_MaintainsRollingWindowOfThreeLatestAttempts()
    {
        JsonArray? history = null;
        for (var i = 1; i <= 5; i++)
        {
            history = CareerService.AppendQuizAttempt(history, new JsonObject
            {
                ["score"] = i * 2,
                ["total"] = 10,
                ["timedOut"] = false,
                ["selections"] = new JsonArray(0, 1, 2, 3),
            }, maxAttempts: 3);
        }

        Assert.NotNull(history);
        Assert.Equal(3, history!.Count);
        Assert.Equal(5, history[0]!["attemptNumber"]!.GetValue<int>());
        Assert.Equal(4, history[1]!["attemptNumber"]!.GetValue<int>());
        Assert.Equal(3, history[2]!["attemptNumber"]!.GetValue<int>());
        Assert.Equal(10, history[0]!["score"]!.GetValue<int>());
    }

    [Fact]
    public void EnforcePrepPlanCap_FreeUserAllowsZeroAndBlocksAtOne()
    {
        CareerService.EnforcePrepPlanCap(existingPlanCount: 0, isPremiumOrAdmin: false);
        var ex = Assert.Throws<ConflictException>(() =>
            CareerService.EnforcePrepPlanCap(existingPlanCount: 1, isPremiumOrAdmin: false));
        Assert.Contains("1 active 4-week prep plan", ex.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void EnforcePrepPlanCap_PremiumOrAdminAllowsUpToFive()
    {
        CareerService.EnforcePrepPlanCap(existingPlanCount: 4, isPremiumOrAdmin: true);
        Assert.Throws<ConflictException>(() =>
            CareerService.EnforcePrepPlanCap(existingPlanCount: 5, isPremiumOrAdmin: true));
    }
}
