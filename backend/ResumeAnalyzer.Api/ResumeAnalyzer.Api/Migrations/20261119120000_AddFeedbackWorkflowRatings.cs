using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using ResumeAnalyzer.Api.Data;

#nullable disable

namespace ResumeAnalyzer.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261119120000_AddFeedbackWorkflowRatings")]
public sealed class AddFeedbackWorkflowRatings : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<int>(name: "parsing_accuracy_rating", schema: "prepai", table: "feedback", type: "integer", nullable: false, defaultValue: 0);
        migrationBuilder.AddColumn<int>(name: "question_relevance_rating", schema: "prepai", table: "feedback", type: "integer", nullable: false, defaultValue: 0);
        migrationBuilder.AddColumn<int>(name: "overall_satisfaction", schema: "prepai", table: "feedback", type: "integer", nullable: false, defaultValue: 0);
        migrationBuilder.AddColumn<string>(name: "friction_comments", schema: "prepai", table: "feedback", type: "text", nullable: false, defaultValue: "");
        migrationBuilder.AddColumn<string>(name: "target_missing_features", schema: "prepai", table: "feedback", type: "text", nullable: false, defaultValue: "");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(name: "parsing_accuracy_rating", schema: "prepai", table: "feedback");
        migrationBuilder.DropColumn(name: "question_relevance_rating", schema: "prepai", table: "feedback");
        migrationBuilder.DropColumn(name: "overall_satisfaction", schema: "prepai", table: "feedback");
        migrationBuilder.DropColumn(name: "friction_comments", schema: "prepai", table: "feedback");
        migrationBuilder.DropColumn(name: "target_missing_features", schema: "prepai", table: "feedback");
    }
}
