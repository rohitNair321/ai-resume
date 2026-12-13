using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using ResumeAnalyzer.Api.Data;

#nullable disable

namespace ResumeAnalyzer.Api.Migrations;

[DbContext(typeof(AppDbContext))]
[Migration("20261119090000_AddUserBillingBypass")]
public sealed class AddUserBillingBypass : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<bool>(
            name: "billing_bypass",
            schema: "prepai",
            table: "users",
            type: "boolean",
            nullable: false,
            defaultValue: false);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(name: "billing_bypass", schema: "prepai", table: "users");
    }
}
