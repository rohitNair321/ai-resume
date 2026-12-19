using System.Text.Json.Nodes;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Modules.ResumeModule;
using Xunit;

namespace ResumeAnalyzer.Api.Tests;

public class ResumeValidationTests
{
    [Fact]
    public void DetectObviousNonResume_RejectsInvoicePdf()
    {
        var invoice = """
            TAX INVOICE
            Invoice Number: INV-2026-0042
            Bill To: Acme Corp
            Subtotal: $4,200.00
            Amount Due: $4,200.00
            Payment Due: 30 days
            """;

        var error = ResumeService.DetectObviousNonResume(invoice);
        Assert.NotNull(error);
        Assert.Contains("invoice or receipt", error, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void DetectObviousNonResume_RejectsUserManualPdf()
    {
        var manual = """
            PrepAI Sprint 1 — User Manual & QA Tester Guide
            Table of Contents
            1. Quick Start Guide
            2. Step-by-Step Guide for Testers
            3. Troubleshooting & Known Limitations
            """;

        var error = ResumeService.DetectObviousNonResume(manual);
        Assert.NotNull(error);
        Assert.Contains("user manual or guide", error, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void DetectObviousNonResume_DoesNotRejectRealResumeMentioningInvoicesOrManuals()
    {
        var resume = """
            Rohit Nair
            Full-Stack Engineer | LinkedIn | GitHub
            Professional Summary: 5+ years building .NET 8 and Angular web applications.
            Experience:
            - Built a tax invoice and subtotal billing engine with PostgreSQL and Stripe.
            - Authored the internal user manual and troubleshooting runbooks for QA teams.
            Skills: C#, .NET 8, Angular, TypeScript, PostgreSQL, Docker
            Education: B.Tech Computer Science, Mumbai University
            """;

        Assert.Null(ResumeService.DetectObviousNonResume(resume));
    }

    [Fact]
    public void DetectObviousNonResume_AllowsMinimalFresherResume()
    {
        var fresher = """
            Ananya Sharma
            Education: B.Tech Information Technology, Pune University (2025)
            Projects: Built a real-time chat app using Node.js and React.
            Skills: JavaScript, React, SQL, Git
            """;

        Assert.Null(ResumeService.DetectObviousNonResume(fresher));
    }

    [Fact]
    public void ValidateParsedResume_ThrowsFriendly400_WhenLlmFlagsNotResume()
    {
        var node = JsonNode.Parse("""
            {
              "isResume": false,
              "documentType": "user manual",
              "notResumeReason": "Contains product instructions rather than a candidate CV.",
              "name": null,
              "skills": []
            }
            """);

        var ex = Assert.Throws<BadRequestException>(() => ResumeService.ValidateParsedResume(node));
        Assert.Equal(400, ex.StatusCode);
        Assert.Contains("doesn't look like a resume", ex.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("user manual", ex.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void ValidateParsedResume_ThrowsFriendly400_WhenNameOrSkillsMissing()
    {
        var node = JsonNode.Parse("""
            {
              "isResume": true,
              "name": "",
              "skills": []
            }
            """);

        var ex = Assert.Throws<BadRequestException>(() => ResumeService.ValidateParsedResume(node));
        Assert.Equal(400, ex.StatusCode);
        Assert.Contains("couldn't find resume details", ex.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void ValidateParsedResume_ReturnsNameAndSkills_ForValidResume()
    {
        var node = JsonNode.Parse("""
            {
              "isResume": true,
              "documentType": "resume",
              "notResumeReason": "",
              "name": "Rohit Nair",
              "skills": ["C#", ".NET 8", "Angular", "PostgreSQL"]
            }
            """);

        var (name, skills) = ResumeService.ValidateParsedResume(node);
        Assert.Equal("Rohit Nair", name);
        Assert.Equal(4, skills.Count);
    }
}
