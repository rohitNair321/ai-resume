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
    public void ShuffleQuizQuestions_DeduplicatesIdenticalOptionsAndRemapsCorrectIndex()
    {
        var raw = JsonNode.Parse("""
            [
              {
                "question": "Which Angular lifecycle order is correct?",
                "options": [
                  "ngOnInit -> ngOnChanges",
                  "ngOnChanges → ngDoCheck → ngAfterContentInit → ngAfterViewInit",
                  "ngOnChanges -> ngDoCheck -> ngAfterContentInit -> ngAfterViewInit",
                  "ngOnDestroy → ngOnInit"
                ],
                "correctIndex": 2,
                "explanation": "ngOnChanges runs before ngDoCheck and content/view init hooks."
              }
            ]
            """);

        var quiz = CareerService.ShuffleQuizQuestions(raw);
        Assert.Single(quiz);

        var question = quiz[0]!.AsObject();
        var options = question["options"]!.AsArray().Select(option => option!.ToString()).ToList();
        var correctIdx = question["correctIndex"]!.GetValue<int>();

        Assert.Equal(3, options.Count);
        Assert.Equal(options.Count, options.Distinct(StringComparer.OrdinalIgnoreCase).Count());
        Assert.Equal("ngOnChanges → ngDoCheck → ngAfterContentInit → ngAfterViewInit", options[correctIdx]);
    }

    [Fact]
    public void ShuffleQuizQuestions_DropsMalformedQuestionWithTooFewUniqueOptions()
    {
        var raw = JsonNode.Parse("""
            [
              {
                "question": "Broken duplicate question",
                "options": ["Same", "same", "Same ", "Other"],
                "correctIndex": 0,
                "explanation": "Should be dropped because fewer than 3 unique options exist."
              }
            ]
            """);

        var quiz = CareerService.ShuffleQuizQuestions(raw);
        Assert.Empty(quiz);
    }

    [Fact]
    public void ShuffleQuizQuestions_PreservesConceptTagAcrossShuffling()
    {
        var raw = JsonNode.Parse("""
            [
              {
                "conceptTag": "Injector Hierarchy",
                "question": "Where does a component-level provider live?",
                "options": ["ElementInjector", "Root Module only", "Browser localStorage", "Web Worker"],
                "correctIndex": 0,
                "explanation": "Component providers register on the component's ElementInjector."
              }
            ]
            """);

        var quiz = CareerService.ShuffleQuizQuestions(raw);
        Assert.Single(quiz);
        Assert.Equal("Injector Hierarchy", quiz[0]!["conceptTag"]!.ToString());
    }

    [Fact]
    public void CalculateQuizDurationSeconds_ScalesByReadingLengthWithinErgonomicWindow()
    {
        var shortQuiz = new JsonArray();
        var longQuiz = new JsonArray();
        for (var i = 0; i < 10; i++)
        {
            shortQuiz.Add(new JsonObject
            {
                ["question"] = $"Short question {i}?",
                ["options"] = new JsonArray("A", "B", "C", "D"),
            });
            longQuiz.Add(new JsonObject
            {
                ["question"] = new string('x', 320),
                ["options"] = new JsonArray(new string('a', 60), new string('b', 60), new string('c', 60), new string('d', 60)),
            });
        }

        var shortSec = CareerService.CalculateQuizDurationSeconds(shortQuiz);
        var longSec = CareerService.CalculateQuizDurationSeconds(longQuiz);

        Assert.InRange(shortSec, 720, 840);   // ~12–14 min for 10 short questions
        Assert.InRange(longSec, 960, 1080);   // ~16–18 min for 10 long code/scenario questions
        Assert.True(longSec > shortSec);
    }

    [Theory]
    [InlineData(0, 10, false)]
    [InlineData(4, 10, false)]
    [InlineData(5, 10, true)]
    [InlineData(8, 10, true)]
    [InlineData(0, 0, false)]
    public void IsQuizAttemptPassing_EnforcesFiftyPercentBar(int score, int total, bool expected)
    {
        Assert.Equal(expected, CareerService.IsQuizAttemptPassing(score, total));
    }

    [Fact]
    public void EnforceDailyDoubtCap_EnforcesFreeFiveAndProTwentyFiveWithHttp429()
    {
        Assert.Equal(4, CareerService.EnforceDailyDoubtCap(usedToday: 0, isPremiumOrAdmin: false));
        Assert.Equal(0, CareerService.EnforceDailyDoubtCap(usedToday: 4, isPremiumOrAdmin: false));

        var freeEx = Assert.Throws<ApiException>(() =>
            CareerService.EnforceDailyDoubtCap(usedToday: 5, isPremiumOrAdmin: false));
        Assert.Equal(429, freeEx.StatusCode);

        Assert.Equal(0, CareerService.EnforceDailyDoubtCap(usedToday: 24, isPremiumOrAdmin: true));
        var proEx = Assert.Throws<ApiException>(() =>
            CareerService.EnforceDailyDoubtCap(usedToday: 25, isPremiumOrAdmin: true));
        Assert.Equal(429, proEx.StatusCode);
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
