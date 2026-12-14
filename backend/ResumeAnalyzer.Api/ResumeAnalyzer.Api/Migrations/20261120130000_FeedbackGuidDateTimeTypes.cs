using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ResumeAnalyzer.Api.Migrations
{
    /// <inheritdoc />
    public partial class FeedbackGuidDateTimeTypes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                ALTER TABLE prepai.feedback
                    ALTER COLUMN id TYPE uuid USING id::uuid,
                    ALTER COLUMN user_id TYPE uuid USING user_id::uuid,
                    ALTER COLUMN created_at TYPE timestamp with time zone USING created_at AT TIME ZONE 'UTC',
                    ALTER COLUMN replied_at TYPE timestamp with time zone USING replied_at AT TIME ZONE 'UTC';
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                ALTER TABLE prepai.feedback
                    ALTER COLUMN id TYPE text USING id::text,
                    ALTER COLUMN user_id TYPE text USING user_id::text,
                    ALTER COLUMN created_at TYPE timestamp without time zone USING created_at AT TIME ZONE 'UTC',
                    ALTER COLUMN replied_at TYPE timestamp without time zone USING replied_at AT TIME ZONE 'UTC';
                """);
        }
    }
}
