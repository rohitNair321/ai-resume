using Microsoft.EntityFrameworkCore;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Core;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.ResumeModule;

public class BulletDiff
{
    public string Original { get; set; } = "";
    public string Rewritten { get; set; } = "";
    public bool Approved { get; set; } = true;
}

public class TailoredSection
{
    public string Title { get; set; } = "Section";
    public List<BulletDiff> Bullets { get; set; } = new();
}

public class TailorResult
{
    public string ResumeId { get; set; } = "";
    public string CandidateName { get; set; } = "Candidate";
    public List<TailoredSection> Sections { get; set; } = new();
}

/// <summary>Port of backend/src/modules/resume/tailor.service.ts (docx npm → OpenXML, pdfkit → QuestPDF).</summary>
public class TailorService
{
    private readonly AppDbContext _db;
    private readonly AiService _ai;
    private readonly Core.Rag.RagService _rag;
    private readonly ILogger<TailorService> _logger;

    public TailorService(AppDbContext db, AiService ai, Core.Rag.RagService rag, ILogger<TailorService> logger)
    {
        _db = db;
        _ai = ai;
        _rag = rag;
        _logger = logger;
    }

    public async Task<TailorResult> Tailor(string resumeId, string jobDescription, string? userId, string? sessionId = null)
    {
        if (string.IsNullOrWhiteSpace(userId) && string.IsNullOrWhiteSpace(sessionId))
            throw new ResumeAnalyzer.Api.Common.UnauthorizedException("An authenticated user or active guest session is required");
        var resume = await _db.Resumes.AsNoTracking().FirstOrDefaultAsync(r => r.Id == resumeId);
        if (resume == null) throw new NotFoundException("Resume not found");
        var ownedByUser = !string.IsNullOrWhiteSpace(userId) && resume.UserId == userId;
        var ownedBySession = !string.IsNullOrWhiteSpace(sessionId) && resume.SessionId == sessionId;
        if (!ownedByUser && !ownedBySession)
            throw new ForbiddenException("Access denied");
        if (string.IsNullOrWhiteSpace(resume.RawText))
            throw new BadRequestException("Resume has no text to tailor");

        // RAG grounding (13.2): surface the JD-most-relevant lines from the candidate's own
        // resume. This matters when the resume exceeds the 4000-char cut below — the retriever
        // guarantees the relevant achievements reach the model even if they'd be truncated.
        var focusBlock = "";
        if (userId != null)
        {
            var bullets = await _rag.RetrieveGrounding(userId, resumeId, jobDescription, limit: 6);
            if (bullets.Count > 0)
                focusBlock = "\n\nMOST JD-RELEVANT achievements from this resume (prioritise rewriting these; keep every fact/number intact):\n"
                    + string.Join("\n", bullets.Select(b => $"- {b}"));
        }

        var prompt = $@"ROLE
You are an expert resume writer who tailors bullets accurately for applicant tracking systems.

CONTEXT
The candidate's resume and target job description are provided below. The resume is the sole source of candidate facts.

RESUME TEXT (first 4000 chars):
{resume.RawText.Substring(0, Math.Min(resume.RawText.Length, 4000))}{focusBlock}

JOB DESCRIPTION (first 1200 chars):
{jobDescription.Substring(0, Math.Min(jobDescription.Length, 1200))}

TASK
1. Extract experience/project bullet points from the resume, grouped by section (e.g. ""Experience"", ""Projects"").
2. For each bullet, provide:
   - the original text
   - a rewritten version optimized for this job description (use supported JD keywords and start with strong action verbs)
   - Keep rewrites truthful — only rephrase, never invent new facts.

REWRITE RULES
- Apply the Google XYZ framework where supported: ""Accomplished [X] as measured by [Y], by doing [Z]"".
- Never fabricate quantitative metrics, team sizes, revenue numbers, or tools the candidate has not used.
- If the original bullet has no quantitative metric, do not invent one; use an explicit placeholder such as [metric]% or [outcome] for the candidate to complete.
- Only use JD keywords that are valid synonyms or genuine extensions of the task described in the original bullet.
- Preserve the candidate's responsibilities, actions, tools, and results. Keep placeholders clearly bracketed and do not present them as facts.

FORMAT
Return ONLY this JSON (no extra text or markdown fences):
{{
  ""sections"": [
    {{
      ""title"": ""Experience"",
      ""bullets"": [
        {{ ""original"": ""original bullet text"", ""rewritten"": ""improved bullet text"" }}
      ]
    }}
  ]
}}

Include at most 3 sections. Each section should have 3–6 bullets.";

        var raw = await _ai.Generate(AiModels.Parser, prompt, temperature: 0.1);

        var rawSections = raw?["sections"] as System.Text.Json.Nodes.JsonArray
            ?? throw new BadRequestException("AI returned unexpected tailoring format");

        var sections = new List<TailoredSection>();
        foreach (var s in rawSections)
        {
            var section = new TailoredSection { Title = s?["title"]?.ToString() ?? "Section" };
            if (s?["bullets"] is System.Text.Json.Nodes.JsonArray bullets)
            {
                foreach (var b in bullets)
                {
                    section.Bullets.Add(new BulletDiff
                    {
                        Original = b?["original"]?.ToString() ?? "",
                        Rewritten = b?["rewritten"]?.ToString() ?? "",
                        Approved = true,
                    });
                }
            }
            sections.Add(section);
        }

        _logger.LogInformation("[Tailor] resumeId={Id} sections={Count}", resumeId, sections.Count);

        return new TailorResult
        {
            ResumeId = resumeId,
            CandidateName = resume.Name ?? "Candidate",
            Sections = sections,
        };
    }

    // ── Template definitions (sizes in half-points, spacing in 20ths of a point) ──

    public record DocxTemplate(
        string Font, int NameSize, string NameColor,
        string SectionFont, int SectionSize, string SectionColor, bool SectionBold,
        string BodyFont, int BodySize, string AccentColor,
        int SectionSpacingBefore, int SectionSpacingAfter);

    public static readonly Dictionary<string, DocxTemplate> Templates = new()
    {
        ["classic"] = new("Calibri", 28, "000000", "Calibri", 24, "2E4057", true, "Calibri", 22, "2E4057", 280, 100),
        ["modern"] = new("Arial", 30, "1A1A2E", "Arial", 22, "0077B6", true, "Arial", 20, "0077B6", 300, 100),
        ["minimal"] = new("Calibri", 26, "222222", "Calibri", 20, "444444", false, "Calibri", 20, "888888", 240, 80),
        ["professional"] = new("Times New Roman", 28, "1B1B1B", "Times New Roman", 24, "1B1B1B", true, "Times New Roman", 22, "1B1B1B", 320, 120),
        ["tech"] = new("Consolas", 26, "0D1117", "Consolas", 22, "238636", true, "Consolas", 20, "238636", 280, 100),
        ["creative"] = new("Trebuchet MS", 30, "4A0E8F", "Trebuchet MS", 24, "4A0E8F", true, "Trebuchet MS", 21, "4A0E8F", 300, 100),
        ["executive"] = new("Garamond", 32, "1C1C1C", "Garamond", 24, "1C1C1C", true, "Garamond", 23, "8B0000", 360, 120),
        ["compact"] = new("Arial", 24, "111111", "Arial", 20, "333333", true, "Arial", 19, "333333", 200, 60),
    };

    public byte[] ExportDocx(TailorResult result, string? templateName)
    {
        var tpl = Templates.GetValueOrDefault(templateName ?? "classic") ?? Templates["classic"];
        var paragraphs = new List<DocxParagraph>
        {
            new DocxParagraph { SpacingAfter = 80 }
                .Add(new DocxRun { Text = result.CandidateName, Bold = true, Size = tpl.NameSize, Color = tpl.NameColor, Font = tpl.Font }),
            new DocxParagraph { SpacingAfter = 240 }
                .Add(new DocxRun { Text = "Tailored Resume", Size = 18, Color = tpl.AccentColor, Font = tpl.Font }),
        };

        foreach (var section in result.Sections)
        {
            paragraphs.Add(new DocxParagraph
            {
                SpacingBefore = tpl.SectionSpacingBefore,
                SpacingAfter = tpl.SectionSpacingAfter,
                BottomBorder = (6, tpl.AccentColor),
            }.Add(new DocxRun
            {
                Text = section.Title.ToUpperInvariant(),
                Bold = tpl.SectionBold,
                Size = tpl.SectionSize,
                Color = tpl.SectionColor,
                Font = tpl.SectionFont,
            }));

            foreach (var bullet in section.Bullets)
            {
                var text = bullet.Approved ? bullet.Rewritten : bullet.Original;
                if (string.IsNullOrWhiteSpace(text)) continue;
                paragraphs.Add(new DocxParagraph { Bullet = true, SpacingAfter = 60 }
                    .Add(new DocxRun { Text = text.Trim(), Size = tpl.BodySize, Font = tpl.BodyFont }));
            }
        }

        return DocxBuilder.Build(paragraphs, tpl.BodyFont, tpl.BodySize);
    }

    // Naukri/RChilli-safe single-column DOCX
    public byte[] ExportNaukriDocx(TailorResult result)
    {
        var paragraphs = new List<DocxParagraph>
        {
            new DocxParagraph { SpacingAfter = 120 }
                .Add(new DocxRun { Text = result.CandidateName, Bold = true, Size = 28, Font = "Arial" }),
            new DocxParagraph { SpacingAfter = 160 }
                .Add(new DocxRun { Text = new string('─', 60), Size = 20, Font = "Arial" }),
        };

        foreach (var section in result.Sections)
        {
            paragraphs.Add(new DocxParagraph { SpacingBefore = 240, SpacingAfter = 80 }
                .Add(new DocxRun { Text = section.Title.ToUpperInvariant(), Bold = true, Size = 22, Font = "Arial" }));

            foreach (var bullet in section.Bullets)
            {
                var text = bullet.Approved ? bullet.Rewritten : bullet.Original;
                if (string.IsNullOrWhiteSpace(text)) continue;
                paragraphs.Add(new DocxParagraph { Bullet = true, SpacingAfter = 60 }
                    .Add(new DocxRun { Text = text.Trim(), Size = 20, Font = "Arial" }));
            }
        }

        return DocxBuilder.Build(paragraphs, "Arial", 20);
    }

    public byte[] ExportPdf(TailorResult result)
    {
        var document = Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Size(PageSizes.A4);
                page.Margin(50);
                page.DefaultTextStyle(x => x.FontSize(10).FontFamily("Helvetica").FontColor("#000000"));

                page.Content().Column(col =>
                {
                    col.Item().Text(result.CandidateName).FontSize(22).Bold();
                    col.Item().Text("Tailored Resume").FontSize(11).FontColor("#6c63ff");
                    col.Item().PaddingBottom(12);

                    foreach (var section in result.Sections)
                    {
                        col.Item().PaddingTop(6).Text(section.Title.ToUpperInvariant()).FontSize(13).Bold();
                        col.Item().PaddingBottom(4).LineHorizontal(0.75f).LineColor("#e0e0e0");

                        foreach (var bullet in section.Bullets)
                        {
                            var text = bullet.Approved ? bullet.Rewritten : bullet.Original;
                            if (string.IsNullOrWhiteSpace(text)) continue;
                            col.Item().PaddingLeft(10).PaddingBottom(3).Text($"• {text.Trim()}").FontSize(10);
                        }

                        col.Item().PaddingBottom(8);
                    }
                });
            });
        });

        return document.GeneratePdf();
    }
}
