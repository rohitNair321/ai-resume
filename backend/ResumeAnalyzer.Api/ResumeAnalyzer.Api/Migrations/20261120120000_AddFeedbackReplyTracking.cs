using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using ResumeAnalyzer.Api.Data;

#nullable disable

namespace ResumeAnalyzer.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261120120000_AddFeedbackReplyTracking")]
public sealed class AddFeedbackReplyTracking : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<DateTime>(name: "replied_at", schema: "prepai", table: "feedback", type: "timestamp without time zone", nullable: true);
        migrationBuilder.AddColumn<string>(name: "replied_by", schema: "prepai", table: "feedback", type: "text", nullable: true);
        migrationBuilder.AddColumn<string>(name: "reply_message", schema: "prepai", table: "feedback", type: "text", nullable: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(name: "replied_at", schema: "prepai", table: "feedback");
        migrationBuilder.DropColumn(name: "replied_by", schema: "prepai", table: "feedback");
        migrationBuilder.DropColumn(name: "reply_message", schema: "prepai", table: "feedback");
    }
}
