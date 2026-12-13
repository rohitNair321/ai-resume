using System.Text.Json.Nodes;

namespace ResumeAnalyzer.Api.Data;

// EF Core entities for the PostgreSQL `prepai` schema (Supabase). EF migrations own
// the schema; column names are snake_case (UseSnakeCaseNamingConvention in Program.cs).
// JSON columns are exposed as JsonNode, stored as jsonb via a value converter.

public class User
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string Email { get; set; } = "";
    public string? Name { get; set; }
    public string? DisplayName { get; set; }
    public string? Username { get; set; }
    public string? AvatarUrl { get; set; }
    public string? Bio { get; set; }
    public string? Location { get; set; }
    public string? LinkedinUrl { get; set; }
    public string? GithubUrl { get; set; }
    public string Language { get; set; } = "en";
    public string? PasswordResetToken { get; set; }
    public DateTime? PasswordResetExpiry { get; set; }
    public string Role { get; set; } = "USER";
    public string Provider { get; set; } = "google";
    public string? PasswordHash { get; set; }
    public bool IsVerified { get; set; }
    public string Plan { get; set; } = "free";   // free | pro | premium (Phase 11)
    public bool BillingBypass { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public class Session
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string Token { get; set; } = Guid.NewGuid().ToString();
    public string? UserId { get; set; }
    public User? User { get; set; }
    public DateTime ExpiresAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public string? GuestResumeId { get; set; }
    public string? GuestPipelineId { get; set; }
}

public class Resume
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string? UserId { get; set; }
    public string? SessionId { get; set; }
    public string FileName { get; set; } = "";
    public int FileSize { get; set; }
    public string MimeType { get; set; } = "";
    public string RawText { get; set; } = "";
    public string? Name { get; set; }
    public string? Email { get; set; }
    public string? Phone { get; set; }
    public string? Location { get; set; }
    public string? Summary { get; set; }
    public JsonNode Skills { get; set; } = new JsonArray();
    public string Experience { get; set; } = "";
    public JsonNode Education { get; set; } = new JsonArray();
    public double TotalYearsExperience { get; set; }
    public string SeniorityLevel { get; set; } = "mid";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public class QuestionSet
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string? ResumeId { get; set; }
    public string? SessionId { get; set; }
    public JsonNode Skills { get; set; } = new JsonArray();
    public string Difficulty { get; set; } = "mixed";
    public int RequestedCount { get; set; }
    public int ActualCount { get; set; }
    // Question items are stored in JSONB (there is no relational InterviewQuestion table).
    // The document carries options, correctOptionIndex, selectedOptionIndex, and the future
    // voiceAudioPath placeholder without a separate column migration.
    public JsonNode Questions { get; set; } = new JsonArray();
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class JobEvaluation
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string? ResumeId { get; set; }
    public string JobDescription { get; set; } = "";
    public double MatchScore { get; set; }
    public string MatchLevel { get; set; } = "";
    public JsonNode MatchedSkills { get; set; } = new JsonArray();
    public JsonNode MissingSkills { get; set; } = new JsonArray();
    public JsonNode NiceToHaveSkills { get; set; } = new JsonArray();
    public string Summary { get; set; } = "";
    public string Recommendation { get; set; } = "";
    public JsonNode UpskillPlan { get; set; } = new JsonArray();
    public JsonNode InterviewReadiness { get; set; } = new JsonObject();
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class JobListing
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string ExternalId { get; set; } = "";
    public string? SearchQuery { get; set; }
    public string Title { get; set; } = "";
    public string Company { get; set; } = "";
    public string Location { get; set; } = "";
    public string Description { get; set; } = "";
    public string? ApplyUrl { get; set; }
    public string? Salary { get; set; }
    public string EmploymentType { get; set; } = "FULLTIME";
    public bool IsRemote { get; set; }
    public JsonNode Skills { get; set; } = new JsonArray();
    public DateTime PostedAt { get; set; } = DateTime.UtcNow;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public class PipelineSession
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string? UserId { get; set; }
    public string ResumeId { get; set; } = "";
    public string? SessionId { get; set; }
    public string JobDescription { get; set; } = "";
    public double MatchScore { get; set; }
    public int QuestionCount { get; set; }
    public string Status { get; set; } = "pending";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public class InterviewSession
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string? UserId { get; set; }
    public string? ResumeId { get; set; }
    public string Mode { get; set; } = "technical";
    public JsonNode Questions { get; set; } = new JsonArray();
    public JsonNode Answers { get; set; } = new JsonArray();
    public double AvgScore { get; set; }
    public int CompletedCount { get; set; }
    public string Status { get; set; } = "in_progress";
    public DateTime StartedAt { get; set; } = DateTime.UtcNow;
    public DateTime? EndedAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class JobTracker
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string UserId { get; set; } = "";
    public string Title { get; set; } = "";
    public string Company { get; set; } = "";
    public string? Location { get; set; }
    public string? Url { get; set; }
    public string? Description { get; set; }
    public string? Salary { get; set; }
    public string? Source { get; set; }
    public string Status { get; set; } = "Saved";
    public string Priority { get; set; } = "Medium";
    public string? Notes { get; set; }
    public DateTime? AppliedAt { get; set; }
    public DateTime? Deadline { get; set; }
    public int? MatchScore { get; set; }
    public string? ScoreReason { get; set; }
    // Phase 15.1 — which parsed resume was used for this application (outcome ↔ resume linkage).
    public string? ResumeId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public class OutreachDraft
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string JobTrackerId { get; set; } = "";
    public string UserId { get; set; } = "";
    public string? RecipientName { get; set; }
    public string? RecipientRole { get; set; }
    public string Channel { get; set; } = "linkedin";
    public string Tone { get; set; } = "professional";
    public string Draft { get; set; } = "";
    public bool IsApproved { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class PrepRoadmap
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string? UserId { get; set; }
    public string? ChatSessionId { get; set; }
    public string? ResumeId { get; set; }
    public string Domain { get; set; } = "fullstack";
    public string? TargetRole { get; set; }
    public JsonNode Week1 { get; set; } = new JsonArray();
    public JsonNode Week2 { get; set; } = new JsonArray();
    public JsonNode Week3 { get; set; } = new JsonArray();
    public JsonNode Week4 { get; set; } = new JsonArray();
    public JsonNode MatchedSkills { get; set; } = new JsonArray();
    public JsonNode MissingSkills { get; set; } = new JsonArray();
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public List<PrepRoadmapProgress> Progress { get; set; } = new();
}

public class PrepRoadmapProgress
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string RoadmapId { get; set; } = "";
    public string UserId { get; set; } = "";
    public int Week { get; set; }
    public int TaskIndex { get; set; }
    public bool Completed { get; set; }
    public DateTime? CompletedAt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class ResumeDocument
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string? UserId { get; set; }
    public string? ResumeId { get; set; }
    public string Title { get; set; } = "My Resume";
    public string Template { get; set; } = "classic";
    public string ColorScheme { get; set; } = "#22c55e";
    public bool IsPublished { get; set; }
    public JsonNode PersonalInfo { get; set; } = new JsonObject();
    public JsonNode Summary { get; set; } = new JsonObject();
    public JsonNode Experience { get; set; } = new JsonArray();
    public JsonNode Education { get; set; } = new JsonArray();
    public JsonNode Skills { get; set; } = new JsonArray();
    public JsonNode Certifications { get; set; } = new JsonArray();
    public JsonNode Projects { get; set; } = new JsonArray();
    public JsonNode Languages { get; set; } = new JsonArray();
    public JsonNode CustomSections { get; set; } = new JsonArray();
    public double? AtsScore { get; set; }
    public DateTime? LastAtsScan { get; set; }
    public string? TargetJobDescription { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public class ResumeDocumentVersion
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string DocumentId { get; set; } = "";
    public int VersionNumber { get; set; }
    public JsonNode Snapshot { get; set; } = new JsonObject();
    public string? Label { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class ChatSession
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string UserId { get; set; } = "";
    public string Title { get; set; } = "New Chat";
    public string? JobDescription { get; set; }
    public string? ResumeId { get; set; }
    public double? MatchScore { get; set; }
    public string? MatchLevel { get; set; }
    public JsonNode MatchedSkills { get; set; } = new JsonArray();
    public JsonNode MissingSkills { get; set; } = new JsonArray();
    public JsonNode Questions { get; set; } = new JsonArray();
    public string? Summary { get; set; }
    public JsonNode Messages { get; set; } = new JsonArray();
    public string? RoadmapId { get; set; }
    public string? GapAnalysisId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public class GapAnalysis
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string? UserId { get; set; }
    public string? ChatSessionId { get; set; }
    public string? ResumeId { get; set; }
    public JsonNode Blocking { get; set; } = new JsonArray();
    public JsonNode NiceToHave { get; set; } = new JsonArray();
    public string Summary { get; set; } = "";
    public double ReadinessScore { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public GapPracticeSession? PracticeSession { get; set; }
}

public class GapPracticeSession
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string UserId { get; set; } = "";
    public string GapAnalysisId { get; set; } = "";
    public JsonNode Questions { get; set; } = new JsonArray();
    public string Status { get; set; } = "in_progress";
    public double AvgScore { get; set; }
    public int CompletedCount { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;

    public List<GapAnswer> Answers { get; set; } = new();
}

public class GapAnswer
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string PracticeSessionId { get; set; } = "";
    public string UserId { get; set; } = "";
    public string Skill { get; set; } = "";
    public string Question { get; set; } = "";
    public string Answer { get; set; } = "";
    public double Score { get; set; }
    public string Feedback { get; set; } = "";
    public string? ImprovedAnswer { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

// ── Spaced repetition (Phase 12.4) ──────────────────────────────────────────

/// <summary>
/// A re-attempt at a previously low-scored question, logged from the review queue.
/// The review "due" computation treats the most recent attempt (across gap answers,
/// mock-interview answers, and these rows) as the current mastery of that question.
/// </summary>
public class ReviewAttempt
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string UserId { get; set; } = "";
    public string Question { get; set; } = "";
    public string? Skill { get; set; }
    public string Answer { get; set; } = "";
    public double Score { get; set; }
    public string Feedback { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

// ── Feedback (Phase 15.3) ────────────────────────────────────────────────────

/// <summary>User feedback submissions (replaces the admin placeholder). Guests may submit
/// with just an email; signed-in submissions link to the user.</summary>
public class Feedback
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid? UserId { get; set; } // Nullable for guest candidates
    public int ParsingAccuracyRating { get; set; }
    public int QuestionRelevanceRating { get; set; }
    public int OverallSatisfaction { get; set; }
    public string FrictionComments { get; set; } = string.Empty;
    public string TargetMissingFeatures { get; set; } = string.Empty;
    public DateTimeOffset? RepliedAt { get; set; }
    public string? RepliedBy { get; set; } // The identifier of the SUPER_ADMIN or ADMIN who responded
    public string? ReplyMessage { get; set; }
    public string? Email { get; set; }
    public int Rating { get; set; }                        // 0-5
    public JsonNode Features { get; set; } = new JsonArray();
    public string Suggestions { get; set; } = "";
    public string Recommend { get; set; } = "not-sure";    // yes | not-sure | no
    public string? Page { get; set; }
    public string Status { get; set; } = "new";            // new | reviewed | resolved
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

// ── Billing / usage (Phase 11) ──────────────────────────────────────────────

/// <summary>A paid subscription lifecycle record (populated once Razorpay is wired).</summary>
public class Subscription
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string UserId { get; set; } = "";
    public string Plan { get; set; } = "pro";          // pro | premium
    public string Status { get; set; } = "active";     // active | cancelled | expired | pending
    public string Provider { get; set; } = "razorpay";
    public string? ProviderSubscriptionId { get; set; }
    public string? ProviderCustomerId { get; set; }
    public DateTime? CurrentPeriodStart { get; set; }
    public DateTime? CurrentPeriodEnd { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Monthly metered usage per user per metric (bucketed by "YYYY-MM").</summary>
public class UsageRecord
{
    public string Id { get; set; } = Guid.NewGuid().ToString();
    public string UserId { get; set; } = "";
    public string Metric { get; set; } = "";   // resume_analysis | mock_interview | export
    public string Period { get; set; } = "";   // "2026-07"
    public int Count { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}
