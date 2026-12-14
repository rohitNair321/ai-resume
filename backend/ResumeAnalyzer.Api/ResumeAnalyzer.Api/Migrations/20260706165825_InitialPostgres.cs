using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ResumeAnalyzer.Api.Migrations
{
    /// <inheritdoc />
    public partial class InitialPostgres : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.EnsureSchema(
                name: "prepai");

            migrationBuilder.CreateTable(
                name: "chat_sessions",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: false),
                    title = table.Column<string>(type: "text", nullable: false),
                    job_description = table.Column<string>(type: "text", nullable: true),
                    resume_id = table.Column<string>(type: "text", nullable: true),
                    match_score = table.Column<double>(type: "double precision", nullable: true),
                    match_level = table.Column<string>(type: "text", nullable: true),
                    matched_skills = table.Column<string>(type: "jsonb", nullable: false),
                    missing_skills = table.Column<string>(type: "jsonb", nullable: false),
                    questions = table.Column<string>(type: "jsonb", nullable: false),
                    summary = table.Column<string>(type: "text", nullable: true),
                    messages = table.Column<string>(type: "jsonb", nullable: false),
                    roadmap_id = table.Column<string>(type: "text", nullable: true),
                    gap_analysis_id = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false),
                    updated_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_chat_sessions", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "gap_analyses",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: true),
                    chat_session_id = table.Column<string>(type: "text", nullable: true),
                    resume_id = table.Column<string>(type: "text", nullable: true),
                    blocking = table.Column<string>(type: "jsonb", nullable: false),
                    nice_to_have = table.Column<string>(type: "jsonb", nullable: false),
                    summary = table.Column<string>(type: "text", nullable: false),
                    readiness_score = table.Column<double>(type: "double precision", nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_gap_analyses", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "interview_sessions",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: true),
                    resume_id = table.Column<string>(type: "text", nullable: true),
                    mode = table.Column<string>(type: "text", nullable: false),
                    questions = table.Column<string>(type: "jsonb", nullable: false),
                    answers = table.Column<string>(type: "jsonb", nullable: false),
                    avg_score = table.Column<double>(type: "double precision", nullable: false),
                    completed_count = table.Column<int>(type: "integer", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    started_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false),
                    ended_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_interview_sessions", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "job_evaluations",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    resume_id = table.Column<string>(type: "text", nullable: true),
                    job_description = table.Column<string>(type: "text", nullable: false),
                    match_score = table.Column<double>(type: "double precision", nullable: false),
                    match_level = table.Column<string>(type: "text", nullable: false),
                    matched_skills = table.Column<string>(type: "jsonb", nullable: false),
                    missing_skills = table.Column<string>(type: "jsonb", nullable: false),
                    nice_to_have_skills = table.Column<string>(type: "jsonb", nullable: false),
                    summary = table.Column<string>(type: "text", nullable: false),
                    recommendation = table.Column<string>(type: "text", nullable: false),
                    upskill_plan = table.Column<string>(type: "jsonb", nullable: false),
                    interview_readiness = table.Column<string>(type: "jsonb", nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_job_evaluations", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "job_listings",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    external_id = table.Column<string>(type: "text", nullable: false),
                    search_query = table.Column<string>(type: "text", nullable: true),
                    title = table.Column<string>(type: "text", nullable: false),
                    company = table.Column<string>(type: "text", nullable: false),
                    location = table.Column<string>(type: "text", nullable: false),
                    description = table.Column<string>(type: "text", nullable: false),
                    apply_url = table.Column<string>(type: "text", nullable: true),
                    salary = table.Column<string>(type: "text", nullable: true),
                    employment_type = table.Column<string>(type: "text", nullable: false),
                    is_remote = table.Column<bool>(type: "boolean", nullable: false),
                    skills = table.Column<string>(type: "jsonb", nullable: false),
                    posted_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false),
                    updated_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_job_listings", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "job_tracker",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: false),
                    title = table.Column<string>(type: "text", nullable: false),
                    company = table.Column<string>(type: "text", nullable: false),
                    location = table.Column<string>(type: "text", nullable: true),
                    url = table.Column<string>(type: "text", nullable: true),
                    description = table.Column<string>(type: "text", nullable: true),
                    salary = table.Column<string>(type: "text", nullable: true),
                    source = table.Column<string>(type: "text", nullable: true),
                    status = table.Column<string>(type: "text", nullable: false),
                    priority = table.Column<string>(type: "text", nullable: false),
                    notes = table.Column<string>(type: "text", nullable: true),
                    applied_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: true),
                    deadline = table.Column<DateTime>(type: "timestamp without time zone", nullable: true),
                    match_score = table.Column<int>(type: "integer", nullable: true),
                    score_reason = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false),
                    updated_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_job_tracker", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "outreach_drafts",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    job_tracker_id = table.Column<string>(type: "text", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: false),
                    recipient_name = table.Column<string>(type: "text", nullable: true),
                    recipient_role = table.Column<string>(type: "text", nullable: true),
                    channel = table.Column<string>(type: "text", nullable: false),
                    tone = table.Column<string>(type: "text", nullable: false),
                    draft = table.Column<string>(type: "text", nullable: false),
                    is_approved = table.Column<bool>(type: "boolean", nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_outreach_drafts", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "pipeline_sessions",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: true),
                    resume_id = table.Column<string>(type: "text", nullable: false),
                    session_id = table.Column<string>(type: "text", nullable: true),
                    job_description = table.Column<string>(type: "text", nullable: false),
                    match_score = table.Column<double>(type: "double precision", nullable: false),
                    question_count = table.Column<int>(type: "integer", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false),
                    updated_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_pipeline_sessions", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "prep_roadmaps",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: true),
                    chat_session_id = table.Column<string>(type: "text", nullable: true),
                    resume_id = table.Column<string>(type: "text", nullable: true),
                    domain = table.Column<string>(type: "text", nullable: false),
                    target_role = table.Column<string>(type: "text", nullable: true),
                    week1 = table.Column<string>(type: "jsonb", nullable: false),
                    week2 = table.Column<string>(type: "jsonb", nullable: false),
                    week3 = table.Column<string>(type: "jsonb", nullable: false),
                    week4 = table.Column<string>(type: "jsonb", nullable: false),
                    matched_skills = table.Column<string>(type: "jsonb", nullable: false),
                    missing_skills = table.Column<string>(type: "jsonb", nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_prep_roadmaps", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "question_sets",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    resume_id = table.Column<string>(type: "text", nullable: true),
                    session_id = table.Column<string>(type: "text", nullable: true),
                    skills = table.Column<string>(type: "jsonb", nullable: false),
                    difficulty = table.Column<string>(type: "text", nullable: false),
                    requested_count = table.Column<int>(type: "integer", nullable: false),
                    actual_count = table.Column<int>(type: "integer", nullable: false),
                    questions = table.Column<string>(type: "jsonb", nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_question_sets", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "resume_document_versions",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    document_id = table.Column<string>(type: "text", nullable: false),
                    version_number = table.Column<int>(type: "integer", nullable: false),
                    snapshot = table.Column<string>(type: "jsonb", nullable: false),
                    label = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_resume_document_versions", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "resume_documents",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: true),
                    resume_id = table.Column<string>(type: "text", nullable: true),
                    title = table.Column<string>(type: "text", nullable: false),
                    template = table.Column<string>(type: "text", nullable: false),
                    color_scheme = table.Column<string>(type: "text", nullable: false),
                    is_published = table.Column<bool>(type: "boolean", nullable: false),
                    personal_info = table.Column<string>(type: "jsonb", nullable: false),
                    summary = table.Column<string>(type: "jsonb", nullable: false),
                    experience = table.Column<string>(type: "jsonb", nullable: false),
                    education = table.Column<string>(type: "jsonb", nullable: false),
                    skills = table.Column<string>(type: "jsonb", nullable: false),
                    certifications = table.Column<string>(type: "jsonb", nullable: false),
                    projects = table.Column<string>(type: "jsonb", nullable: false),
                    languages = table.Column<string>(type: "jsonb", nullable: false),
                    custom_sections = table.Column<string>(type: "jsonb", nullable: false),
                    ats_score = table.Column<double>(type: "double precision", nullable: true),
                    last_ats_scan = table.Column<DateTime>(type: "timestamp without time zone", nullable: true),
                    target_job_description = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false),
                    updated_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_resume_documents", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "resumes",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: true),
                    session_id = table.Column<string>(type: "text", nullable: true),
                    file_name = table.Column<string>(type: "text", nullable: false),
                    file_size = table.Column<int>(type: "integer", nullable: false),
                    mime_type = table.Column<string>(type: "text", nullable: false),
                    raw_text = table.Column<string>(type: "text", nullable: false),
                    name = table.Column<string>(type: "text", nullable: true),
                    email = table.Column<string>(type: "text", nullable: true),
                    phone = table.Column<string>(type: "text", nullable: true),
                    location = table.Column<string>(type: "text", nullable: true),
                    summary = table.Column<string>(type: "text", nullable: true),
                    skills = table.Column<string>(type: "jsonb", nullable: false),
                    experience = table.Column<string>(type: "text", nullable: false),
                    education = table.Column<string>(type: "jsonb", nullable: false),
                    total_years_experience = table.Column<double>(type: "double precision", nullable: false),
                    seniority_level = table.Column<string>(type: "text", nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false),
                    updated_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_resumes", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "users",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    email = table.Column<string>(type: "text", nullable: false),
                    name = table.Column<string>(type: "text", nullable: true),
                    display_name = table.Column<string>(type: "text", nullable: true),
                    username = table.Column<string>(type: "text", nullable: true),
                    avatar_url = table.Column<string>(type: "text", nullable: true),
                    bio = table.Column<string>(type: "text", nullable: true),
                    location = table.Column<string>(type: "text", nullable: true),
                    linkedin_url = table.Column<string>(type: "text", nullable: true),
                    github_url = table.Column<string>(type: "text", nullable: true),
                    language = table.Column<string>(type: "text", nullable: false),
                    password_reset_token = table.Column<string>(type: "text", nullable: true),
                    password_reset_expiry = table.Column<DateTime>(type: "timestamp without time zone", nullable: true),
                    role = table.Column<string>(type: "text", nullable: false),
                    provider = table.Column<string>(type: "text", nullable: false),
                    password_hash = table.Column<string>(type: "text", nullable: true),
                    is_verified = table.Column<bool>(type: "boolean", nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false),
                    updated_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_users", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "gap_practice_sessions",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: false),
                    gap_analysis_id = table.Column<string>(type: "text", nullable: false),
                    questions = table.Column<string>(type: "jsonb", nullable: false),
                    status = table.Column<string>(type: "text", nullable: false),
                    avg_score = table.Column<double>(type: "double precision", nullable: false),
                    completed_count = table.Column<int>(type: "integer", nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false),
                    updated_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_gap_practice_sessions", x => x.id);
                    table.ForeignKey(
                        name: "fk_gap_practice_sessions_gap_analyses_gap_analysis_id",
                        column: x => x.gap_analysis_id,
                        principalSchema: "prepai",
                        principalTable: "gap_analyses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "prep_roadmap_progress",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    roadmap_id = table.Column<string>(type: "text", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: false),
                    week = table.Column<int>(type: "integer", nullable: false),
                    task_index = table.Column<int>(type: "integer", nullable: false),
                    completed = table.Column<bool>(type: "boolean", nullable: false),
                    completed_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_prep_roadmap_progress", x => x.id);
                    table.ForeignKey(
                        name: "fk_prep_roadmap_progress_prep_roadmaps_roadmap_id",
                        column: x => x.roadmap_id,
                        principalSchema: "prepai",
                        principalTable: "prep_roadmaps",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "sessions",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    token = table.Column<string>(type: "text", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: true),
                    expires_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false),
                    guest_resume_id = table.Column<string>(type: "text", nullable: true),
                    guest_pipeline_id = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_sessions", x => x.id);
                    table.ForeignKey(
                        name: "fk_sessions_users_user_id",
                        column: x => x.user_id,
                        principalSchema: "prepai",
                        principalTable: "users",
                        principalColumn: "id");
                });

            migrationBuilder.CreateTable(
                name: "gap_answers",
                schema: "prepai",
                columns: table => new
                {
                    id = table.Column<string>(type: "text", nullable: false),
                    practice_session_id = table.Column<string>(type: "text", nullable: false),
                    user_id = table.Column<string>(type: "text", nullable: false),
                    skill = table.Column<string>(type: "text", nullable: false),
                    question = table.Column<string>(type: "text", nullable: false),
                    answer = table.Column<string>(type: "text", nullable: false),
                    score = table.Column<double>(type: "double precision", nullable: false),
                    feedback = table.Column<string>(type: "text", nullable: false),
                    improved_answer = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_gap_answers", x => x.id);
                    table.ForeignKey(
                        name: "fk_gap_answers_gap_practice_sessions_practice_session_id",
                        column: x => x.practice_session_id,
                        principalSchema: "prepai",
                        principalTable: "gap_practice_sessions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_gap_answers_practice_session_id",
                schema: "prepai",
                table: "gap_answers",
                column: "practice_session_id");

            migrationBuilder.CreateIndex(
                name: "ix_gap_practice_sessions_gap_analysis_id",
                schema: "prepai",
                table: "gap_practice_sessions",
                column: "gap_analysis_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_prep_roadmap_progress_roadmap_id",
                schema: "prepai",
                table: "prep_roadmap_progress",
                column: "roadmap_id");

            migrationBuilder.CreateIndex(
                name: "ix_sessions_user_id",
                schema: "prepai",
                table: "sessions",
                column: "user_id");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "chat_sessions",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "gap_answers",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "interview_sessions",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "job_evaluations",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "job_listings",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "job_tracker",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "outreach_drafts",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "pipeline_sessions",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "prep_roadmap_progress",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "question_sets",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "resume_document_versions",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "resume_documents",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "resumes",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "sessions",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "gap_practice_sessions",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "prep_roadmaps",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "users",
                schema: "prepai");

            migrationBuilder.DropTable(
                name: "gap_analyses",
                schema: "prepai");
        }
    }
}
