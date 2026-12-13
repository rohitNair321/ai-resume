using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace ResumeAnalyzer.Api.Data;

public class AppDbContext : DbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options) { }

    public DbSet<User> Users => Set<User>();
    public DbSet<Session> Sessions => Set<Session>();
    public DbSet<Resume> Resumes => Set<Resume>();
    public DbSet<QuestionSet> QuestionSets => Set<QuestionSet>();
    public DbSet<JobEvaluation> JobEvaluations => Set<JobEvaluation>();
    public DbSet<JobListing> JobListings => Set<JobListing>();
    public DbSet<PipelineSession> PipelineSessions => Set<PipelineSession>();
    public DbSet<InterviewSession> InterviewSessions => Set<InterviewSession>();
    public DbSet<JobTracker> JobTrackers => Set<JobTracker>();
    public DbSet<OutreachDraft> OutreachDrafts => Set<OutreachDraft>();
    public DbSet<PrepRoadmap> PrepRoadmaps => Set<PrepRoadmap>();
    public DbSet<PrepRoadmapProgress> PrepRoadmapProgresses => Set<PrepRoadmapProgress>();
    public DbSet<ResumeDocument> ResumeDocuments => Set<ResumeDocument>();
    public DbSet<ResumeDocumentVersion> ResumeDocumentVersions => Set<ResumeDocumentVersion>();
    public DbSet<ChatSession> ChatSessions => Set<ChatSession>();
    public DbSet<GapAnalysis> GapAnalyses => Set<GapAnalysis>();
    public DbSet<GapPracticeSession> GapPracticeSessions => Set<GapPracticeSession>();
    public DbSet<GapAnswer> GapAnswers => Set<GapAnswer>();
    public DbSet<Subscription> Subscriptions => Set<Subscription>();
    public DbSet<UsageRecord> UsageRecords => Set<UsageRecord>();
    public DbSet<ReviewAttempt> ReviewAttempts => Set<ReviewAttempt>();
    public DbSet<Feedback> Feedbacks { get; set; } = null!;

    /// <summary>
    /// Map every JsonNode property to a Postgres jsonb column (string round-trip)
    /// before model discovery — otherwise EF treats JsonNode as an entity type.
    /// </summary>
    protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
    {
        configurationBuilder.Properties<JsonNode>()
            .HaveConversion<JsonNodeConverter, JsonNodeComparer>()
            .HaveColumnType("jsonb");
    }

    protected override void OnModelCreating(ModelBuilder mb)
    {
        // All PrepAI tables live in a dedicated schema so they never collide with
        // other apps sharing this Supabase database (portfolio app uses `public`).
        mb.HasDefaultSchema("prepai");

        // ── Table names ────────────────────────────────────────────────────────
        mb.Entity<User>().ToTable("users");
        mb.Entity<Session>().ToTable("sessions");
        mb.Entity<Resume>().ToTable("resumes");
        mb.Entity<QuestionSet>().ToTable("question_sets");
        mb.Entity<JobEvaluation>().ToTable("job_evaluations");
        mb.Entity<JobListing>().ToTable("job_listings");
        mb.Entity<PipelineSession>().ToTable("pipeline_sessions");
        mb.Entity<InterviewSession>().ToTable("interview_sessions");
        mb.Entity<JobTracker>().ToTable("job_tracker");
        mb.Entity<OutreachDraft>().ToTable("outreach_drafts");
        mb.Entity<PrepRoadmap>().ToTable("prep_roadmaps");
        mb.Entity<PrepRoadmapProgress>().ToTable("prep_roadmap_progress");
        mb.Entity<ResumeDocument>().ToTable("resume_documents");
        mb.Entity<ResumeDocumentVersion>().ToTable("resume_document_versions");
        mb.Entity<ChatSession>().ToTable("chat_sessions");
        mb.Entity<GapAnalysis>().ToTable("gap_analyses");
        mb.Entity<GapPracticeSession>().ToTable("gap_practice_sessions");
        mb.Entity<GapAnswer>().ToTable("gap_answers");
        mb.Entity<Subscription>().ToTable("subscriptions");
        mb.Entity<UsageRecord>().ToTable("usage_records");
        mb.Entity<ReviewAttempt>().ToTable("review_attempts");
        mb.Entity<Feedback>().ToTable("feedback");

        // One usage row per (user, metric, month) — enables atomic upsert/increment.
        mb.Entity<UsageRecord>().HasIndex(u => new { u.UserId, u.Metric, u.Period }).IsUnique();
        mb.Entity<ReviewAttempt>().HasIndex(r => new { r.UserId, r.CreatedAt });
        mb.Entity<Feedback>().HasIndex(f => f.CreatedAt);
        mb.Entity<Subscription>().HasIndex(s => s.UserId);

        // ── Relationships used by the app ──────────────────────────────────────
        mb.Entity<Session>()
            .HasOne(s => s.User)
            .WithMany()
            .HasForeignKey(s => s.UserId);

        mb.Entity<PrepRoadmap>()
            .HasMany(r => r.Progress)
            .WithOne()
            .HasForeignKey(p => p.RoadmapId);

        mb.Entity<GapAnalysis>()
            .HasOne(g => g.PracticeSession)
            .WithOne()
            .HasForeignKey<GapPracticeSession>(p => p.GapAnalysisId);

        mb.Entity<GapPracticeSession>()
            .HasMany(p => p.Answers)
            .WithOne()
            .HasForeignKey(a => a.PracticeSessionId);

        // Column names come from UseSnakeCaseNamingConvention() (Program.cs):
        // DisplayName → display_name, ResumeId → resume_id, etc.
    }

    public static string NodeToJson(JsonNode? node) => node?.ToJsonString() ?? "null";

    public static JsonNode JsonToNode(string? json)
    {
        if (string.IsNullOrEmpty(json) || json == "null") return new JsonObject();
        return JsonNode.Parse(json) ?? new JsonObject();
    }

    public class JsonNodeConverter : ValueConverter<JsonNode, string>
    {
        public JsonNodeConverter() : base(node => NodeToJson(node), str => JsonToNode(str)) { }
    }

    public class JsonNodeComparer : ValueComparer<JsonNode>
    {
        public JsonNodeComparer() : base(
            (a, b) => NodeToJson(a) == NodeToJson(b),
            v => NodeToJson(v).GetHashCode(),
            v => JsonToNode(NodeToJson(v)))
        { }
    }

    /// <summary>Prisma updates updatedAt client-side; mirror that behaviour.</summary>
    public override Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
    {
        foreach (var entry in ChangeTracker.Entries())
        {
            if (entry.State != EntityState.Modified) continue;
            var prop = entry.Entity.GetType().GetProperty("UpdatedAt");
            if (prop != null && prop.PropertyType == typeof(DateTime))
            {
                prop.SetValue(entry.Entity, DateTime.UtcNow);
            }
        }
        return base.SaveChangesAsync(cancellationToken);
    }
}
