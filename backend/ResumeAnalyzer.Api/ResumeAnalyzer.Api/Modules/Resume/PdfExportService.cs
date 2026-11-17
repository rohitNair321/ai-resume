using System.Text.Json.Nodes;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.ResumeModule;

/// <summary>
/// Port of backend/src/modules/resume/pdf-export.service.ts.
/// pdfkit → QuestPDF, docx npm → DocxBuilder (OpenXML).
/// </summary>
public class PdfExportService
{
    private static readonly Dictionary<string, string> TplAccents = new()
    {
        ["classic"] = "#2E4057",
        ["modern"] = "#0077B6",
        ["minimal"] = "#444444",
        ["professional"] = "#1B1B1B",
        ["tech"] = "#238636",
        ["creative"] = "#4A0E8F",
        ["executive"] = "#8B0000",
        ["compact"] = "#333333",
    };

    private static string ResolveAccent(string template, string? colorScheme)
    {
        if (!string.IsNullOrEmpty(colorScheme) && colorScheme != "#22c55e") return colorScheme;
        return TplAccents.GetValueOrDefault(template, "#2E4057");
    }

    private static string PdfFont(string template) => template switch
    {
        "tech" => "Courier New",
        "executive" => "Times New Roman",
        _ => "Helvetica",
    };

    private static string S(JsonNode? v) => v?.ToString()?.Trim() ?? "";

    private readonly TailorService _tailorService;
    private readonly ResumeDocumentService _docService;

    public PdfExportService(TailorService tailorService, ResumeDocumentService docService)
    {
        _tailorService = tailorService;
        _docService = docService;
    }

    // ── Tailor-feature exports ────────────────────────────────────────────────
    public byte[] ExportTailoredPdf(TailorResult payload) => _tailorService.ExportPdf(payload);
    public byte[] ExportTailoredDocx(TailorResult payload, string? template) => _tailorService.ExportDocx(payload, template);
    public byte[] ExportTailoredNaukriDocx(TailorResult payload) => _tailorService.ExportNaukriDocx(payload);

    // ── ResumeDocument exports — full sections ────────────────────────────────
    public async Task<byte[]> ExportDocumentPdf(string documentId, string userId)
        => PdfFromDocument(await _docService.GetDocument(documentId, userId));

    public async Task<byte[]> ExportDocumentDocx(string documentId, string userId)
        => DocxFromDocument(await _docService.GetDocument(documentId, userId));

    public async Task<byte[]> ExportDocumentNaukriDocx(string documentId, string userId)
        => NaukriDocxFromDocument(await _docService.GetDocument(documentId, userId));

    // ── Shared section extraction ─────────────────────────────────────────────

    private static List<JsonNode> Items(JsonNode node) =>
        node is JsonArray arr ? arr.Where(x => x != null).Select(x => x!).ToList() : new List<JsonNode>();

    private static bool HasText(JsonNode? v) => !string.IsNullOrWhiteSpace(v?.ToString());

    // ── PDF renderer (QuestPDF) ───────────────────────────────────────────────

    private byte[] PdfFromDocument(ResumeDocument d)
    {
        var template = d.Template ?? "classic";
        var accent = ResolveAccent(template, d.ColorScheme);
        var font = PdfFont(template);
        var pi = d.PersonalInfo;

        var exp = Items(d.Experience).Where(e =>
            HasText(e["title"]) || HasText(e["company"]) ||
            Items(e["bullets"] ?? new JsonArray()).Any(b => HasText(b["text"]))).ToList();
        var edu = Items(d.Education).Where(e => HasText(e["institution"]) || HasText(e["degree"])).ToList();
        var skills = Items(d.Skills).Where(g => JsonUtil.StringList(g["items"]).Any(x => !string.IsNullOrWhiteSpace(x))).ToList();
        var certs = Items(d.Certifications).Where(c => HasText(c["name"])).ToList();
        var projects = Items(d.Projects).Where(p => HasText(p["name"])).ToList();
        var langs = Items(d.Languages).Where(l => HasText(l["name"])).ToList();
        var custom = Items(d.CustomSections).Where(x => HasText(x["title"]) || HasText(x["content"])).ToList();

        var fullName = $"{S(pi["firstName"])} {S(pi["lastName"])}".Trim();
        if (fullName.Length == 0) fullName = "Resume";

        var document = QuestPDF.Fluent.Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Size(PageSizes.A4);
                page.Margin(50);
                page.DefaultTextStyle(x => x.FontSize(9.5f).FontFamily(font).FontColor("#222222"));

                page.Content().Column(col =>
                {
                    void SecTitle(string title)
                    {
                        col.Item().PaddingTop(8).Text(title.ToUpperInvariant()).FontSize(11).Bold().FontColor(accent);
                        col.Item().PaddingBottom(4).LineHorizontal(0.75f).LineColor(accent);
                    }

                    // ── Header ────────────────────────────────────────────────
                    col.Item().AlignCenter().Text(fullName).FontSize(22).Bold().FontColor("#111111");
                    if (HasText(pi["jobTitle"]))
                        col.Item().AlignCenter().Text(S(pi["jobTitle"])).FontSize(11).FontColor(accent);

                    var contacts = new[] { pi["email"], pi["phone"], pi["location"], pi["linkedinUrl"], pi["githubUrl"] }
                        .Select(S).Where(s => s.Length > 0).ToList();
                    if (contacts.Count > 0)
                        col.Item().AlignCenter().Text(string.Join("  •  ", contacts)).FontSize(8.5f).FontColor("#555555");

                    col.Item().PaddingTop(6).LineHorizontal(2).LineColor(accent);
                    col.Item().PaddingBottom(6);

                    // ── Summary ───────────────────────────────────────────────
                    var summary = d.Summary["text"]?.ToString()?.Trim();
                    if (!string.IsNullOrEmpty(summary))
                    {
                        SecTitle("Summary");
                        col.Item().PaddingBottom(6).Text(summary).FontSize(9.5f);
                    }

                    // ── Experience ────────────────────────────────────────────
                    if (exp.Count > 0)
                    {
                        SecTitle("Experience");
                        foreach (var e in exp)
                        {
                            var title = S(e["title"]);
                            var co = string.Join(", ", new[] { S(e["company"]), S(e["location"]) }.Where(x => x.Length > 0));
                            var startDate = S(e["startDate"]);
                            var isCurrent = e["isCurrent"]?.GetValue<bool?>() ?? false;
                            var endDate = isCurrent ? "Present" : (S(e["endDate"]).Length > 0 ? S(e["endDate"]) : "Present");
                            var dateStr = startDate.Length > 0 ? $"{startDate} – {endDate}" : "";

                            if (title.Length > 0)
                            {
                                col.Item().Row(row =>
                                {
                                    row.RelativeItem().Text(title).FontSize(9.5f).Bold().FontColor("#000000");
                                    if (dateStr.Length > 0)
                                        row.ConstantItem(130).AlignRight().Text(dateStr).FontSize(8.5f).Italic().FontColor("#666666");
                                });
                            }
                            if (co.Length > 0)
                                col.Item().Text(co).FontSize(9).FontColor("#555555");

                            foreach (var b in Items(e["bullets"] ?? new JsonArray()))
                            {
                                var bt = S(b["text"] ?? b);
                                if (bt.Length == 0) continue;
                                col.Item().PaddingLeft(8).Text($"• {bt}").FontSize(9);
                            }
                            col.Item().PaddingBottom(5);
                        }
                    }

                    // ── Education ─────────────────────────────────────────────
                    if (edu.Count > 0)
                    {
                        SecTitle("Education");
                        foreach (var e in edu)
                        {
                            var deg = string.Join(" ", new[] { S(e["degree"]), S(e["field"]) }.Where(x => x.Length > 0));
                            var gpa = HasText(e["gpa"]) ? $" · GPA {S(e["gpa"])}" : "";
                            var dateStr = string.Join(" – ", new[] { S(e["startDate"]), S(e["endDate"]) }.Where(x => x.Length > 0)) + gpa;

                            if (deg.Length > 0)
                            {
                                col.Item().Row(row =>
                                {
                                    row.RelativeItem().Text(deg).FontSize(9.5f).Bold().FontColor("#000000");
                                    if (dateStr.Length > 0)
                                        row.ConstantItem(150).AlignRight().Text(dateStr).FontSize(8.5f).Italic().FontColor("#666666");
                                });
                            }
                            if (HasText(e["institution"]))
                                col.Item().Text(S(e["institution"])).FontSize(9).FontColor("#555555");
                            col.Item().PaddingBottom(4);
                        }
                    }

                    // ── Skills ────────────────────────────────────────────────
                    if (skills.Count > 0)
                    {
                        SecTitle("Skills");
                        foreach (var g in skills)
                        {
                            var itemsStr = string.Join(", ", JsonUtil.StringList(g["items"]).Where(x => !string.IsNullOrWhiteSpace(x)));
                            if (itemsStr.Length == 0) continue;
                            col.Item().Text(text =>
                            {
                                text.Span($"{S(g["category"])}: ").FontSize(9).Bold().FontColor("#000000");
                                text.Span(itemsStr).FontSize(9).FontColor("#333333");
                            });
                        }
                        col.Item().PaddingBottom(4);
                    }

                    // ── Certifications ────────────────────────────────────────
                    if (certs.Count > 0)
                    {
                        SecTitle("Certifications");
                        foreach (var c in certs)
                        {
                            var parts = string.Join(" — ", new[] { S(c["name"]), S(c["issuer"]) }.Where(x => x.Length > 0));
                            var date = S(c["date"]);
                            col.Item().Text(date.Length > 0 ? $"{parts} ({date})" : parts).FontSize(9);
                        }
                        col.Item().PaddingBottom(4);
                    }

                    // ── Projects ──────────────────────────────────────────────
                    if (projects.Count > 0)
                    {
                        SecTitle("Projects");
                        foreach (var p in projects)
                        {
                            var tech = string.Join(", ", JsonUtil.StringList(p["technologies"]).Where(x => !string.IsNullOrWhiteSpace(x)));
                            col.Item().Text(text =>
                            {
                                text.Span(S(p["name"])).FontSize(9.5f).Bold().FontColor("#000000");
                                if (HasText(p["url"])) text.Span($"  {S(p["url"])}").FontSize(8.5f).FontColor("#0066cc");
                            });
                            if (HasText(p["description"]))
                                col.Item().Text(S(p["description"])).FontSize(9).FontColor("#333333");
                            if (tech.Length > 0)
                                col.Item().Text(tech).FontSize(8.5f).Italic().FontColor("#666666");
                            col.Item().PaddingBottom(4);
                        }
                    }

                    // ── Languages ─────────────────────────────────────────────
                    if (langs.Count > 0)
                    {
                        SecTitle("Languages");
                        var langStr = string.Join("  •  ", langs.Select(l => $"{S(l["name"])} ({S(l["proficiency"])})"));
                        col.Item().PaddingBottom(4).Text(langStr).FontSize(9);
                    }

                    // ── Custom Sections ───────────────────────────────────────
                    foreach (var cs in custom)
                    {
                        SecTitle(S(cs["title"]).Length > 0 ? S(cs["title"]) : "Additional");
                        if (HasText(cs["content"]))
                            col.Item().PaddingBottom(4).Text(S(cs["content"])).FontSize(9);
                    }
                });
            });
        });

        return document.GeneratePdf();
    }

    // ── DOCX renderer ─────────────────────────────────────────────────────────

    private byte[] DocxFromDocument(ResumeDocument d)
    {
        var template = d.Template ?? "classic";
        var pi = d.PersonalInfo;
        var accent = ResolveAccent(template, d.ColorScheme).Replace("#", "");
        int Sz(double pt) => (int)Math.Round(pt * 2);
        var fullName = $"{S(pi["firstName"])} {S(pi["lastName"])}".Trim();
        if (fullName.Length == 0) fullName = "Resume";

        var paragraphs = new List<DocxParagraph>();

        DocxParagraph P(string text, bool bold = false, bool italic = false, double size = 10,
            string? color = null, bool center = false, int before = 0, int after = 80)
            => new DocxParagraph { Center = center, SpacingBefore = before, SpacingAfter = after }
                .Add(new DocxRun { Text = text, Bold = bold, Italic = italic, Size = Sz(size), Color = color?.Replace("#", ""), Font = "Calibri" });

        DocxParagraph SecHead(string title)
            => new DocxParagraph { SpacingBefore = 280, SpacingAfter = 100, BottomBorder = (6, accent) }
                .Add(new DocxRun { Text = title.ToUpperInvariant(), Bold = true, Size = Sz(11), Color = accent, Font = "Calibri" });

        // ── Header ────────────────────────────────────────────────────────────
        paragraphs.Add(P(fullName, bold: true, size: 22, center: true, after: 40));
        if (HasText(pi["jobTitle"]))
            paragraphs.Add(P(S(pi["jobTitle"]), size: 11, color: accent, center: true, after: 40));
        var contacts = new[] { pi["email"], pi["phone"], pi["location"], pi["linkedinUrl"], pi["githubUrl"] }
            .Select(S).Where(s => s.Length > 0).ToList();
        if (contacts.Count > 0)
            paragraphs.Add(P(string.Join("  •  ", contacts), size: 9, color: "555555", center: true, after: 160));

        // ── Summary ───────────────────────────────────────────────────────────
        var summary = d.Summary["text"]?.ToString()?.Trim();
        if (!string.IsNullOrEmpty(summary))
        {
            paragraphs.Add(SecHead("Summary"));
            paragraphs.Add(P(summary, size: 9.5, after: 120));
        }

        // ── Experience ────────────────────────────────────────────────────────
        var exp = Items(d.Experience).Where(e =>
            HasText(e["title"]) || HasText(e["company"]) ||
            Items(e["bullets"] ?? new JsonArray()).Any(b => HasText(b["text"]))).ToList();
        if (exp.Count > 0)
        {
            paragraphs.Add(SecHead("Experience"));
            foreach (var e in exp)
            {
                var title = S(e["title"]);
                var company = string.Join(", ", new[] { S(e["company"]), S(e["location"]) }.Where(x => x.Length > 0));
                var startDate = S(e["startDate"]);
                var isCurrent = e["isCurrent"]?.GetValue<bool?>() ?? false;
                var endDate = isCurrent ? "Present" : (S(e["endDate"]).Length > 0 ? S(e["endDate"]) : "Present");
                var dateStr = startDate.Length > 0 ? $"{startDate} – {endDate}" : "";

                var titlePara = new DocxParagraph { SpacingAfter = 40 };
                if (title.Length > 0) titlePara.Add(new DocxRun { Text = title, Bold = true, Size = Sz(10), Font = "Calibri" });
                if (dateStr.Length > 0) titlePara.Add(new DocxRun { Text = $"  ({dateStr})", Italic = true, Size = Sz(8.5), Color = "666666", Font = "Calibri" });
                if (titlePara.Runs.Count > 0) paragraphs.Add(titlePara);

                if (company.Length > 0)
                    paragraphs.Add(P(company, size: 9, color: "555555", after: 40));

                foreach (var b in Items(e["bullets"] ?? new JsonArray()))
                {
                    var bt = S(b["text"] ?? b);
                    if (bt.Length == 0) continue;
                    paragraphs.Add(new DocxParagraph { Bullet = true, SpacingAfter = 40 }
                        .Add(new DocxRun { Text = bt, Size = Sz(9), Font = "Calibri" }));
                }
                paragraphs.Add(new DocxParagraph { SpacingAfter = 60 });
            }
        }

        // ── Education ─────────────────────────────────────────────────────────
        var edu = Items(d.Education).Where(e => HasText(e["institution"]) || HasText(e["degree"])).ToList();
        if (edu.Count > 0)
        {
            paragraphs.Add(SecHead("Education"));
            foreach (var e in edu)
            {
                var deg = string.Join(" ", new[] { S(e["degree"]), S(e["field"]) }.Where(x => x.Length > 0));
                var gpa = HasText(e["gpa"]) ? $" · GPA {S(e["gpa"])}" : "";
                var dateStr = string.Join(" – ", new[] { S(e["startDate"]), S(e["endDate"]) }.Where(x => x.Length > 0)) + gpa;

                var degPara = new DocxParagraph { SpacingAfter = 40 };
                if (deg.Length > 0) degPara.Add(new DocxRun { Text = deg, Bold = true, Size = Sz(10), Font = "Calibri" });
                if (dateStr.Length > 0) degPara.Add(new DocxRun { Text = $"  ({dateStr})", Italic = true, Size = Sz(8.5), Color = "666666", Font = "Calibri" });
                if (degPara.Runs.Count > 0) paragraphs.Add(degPara);

                if (HasText(e["institution"]))
                    paragraphs.Add(P(S(e["institution"]), size: 9, color: "555555", after: 80));
            }
        }

        // ── Skills ────────────────────────────────────────────────────────────
        var skills = Items(d.Skills).Where(g => JsonUtil.StringList(g["items"]).Any(x => !string.IsNullOrWhiteSpace(x))).ToList();
        if (skills.Count > 0)
        {
            paragraphs.Add(SecHead("Skills"));
            foreach (var g in skills)
            {
                var itemsStr = string.Join(", ", JsonUtil.StringList(g["items"]).Where(x => !string.IsNullOrWhiteSpace(x)));
                if (itemsStr.Length == 0) continue;
                paragraphs.Add(new DocxParagraph { SpacingAfter = 60 }
                    .Add(new DocxRun { Text = $"{S(g["category"])}: ", Bold = true, Size = Sz(9.5), Font = "Calibri" })
                    .Add(new DocxRun { Text = itemsStr, Size = Sz(9.5), Font = "Calibri" }));
            }
        }

        // ── Certifications ────────────────────────────────────────────────────
        var certs = Items(d.Certifications).Where(c => HasText(c["name"])).ToList();
        if (certs.Count > 0)
        {
            paragraphs.Add(SecHead("Certifications"));
            foreach (var c in certs)
            {
                var parts = string.Join(" — ", new[] { S(c["name"]), S(c["issuer"]) }.Where(x => x.Length > 0));
                var date = S(c["date"]);
                paragraphs.Add(P(date.Length > 0 ? $"{parts} ({date})" : parts, size: 9, after: 60));
            }
        }

        // ── Projects ──────────────────────────────────────────────────────────
        var projects = Items(d.Projects).Where(p => HasText(p["name"])).ToList();
        if (projects.Count > 0)
        {
            paragraphs.Add(SecHead("Projects"));
            foreach (var pr in projects)
            {
                var tech = string.Join(", ", JsonUtil.StringList(pr["technologies"]).Where(x => !string.IsNullOrWhiteSpace(x)));
                var namePara = new DocxParagraph { SpacingAfter = 40 }
                    .Add(new DocxRun { Text = S(pr["name"]), Bold = true, Size = Sz(10), Font = "Calibri" });
                if (HasText(pr["url"])) namePara.Add(new DocxRun { Text = $"  {S(pr["url"])}", Size = Sz(8.5), Color = "0066CC", Font = "Calibri" });
                paragraphs.Add(namePara);
                if (HasText(pr["description"])) paragraphs.Add(P(S(pr["description"]), size: 9, after: 40));
                if (tech.Length > 0) paragraphs.Add(P(tech, size: 8.5, italic: true, color: "666666", after: 80));
            }
        }

        // ── Languages ─────────────────────────────────────────────────────────
        var langs = Items(d.Languages).Where(l => HasText(l["name"])).ToList();
        if (langs.Count > 0)
        {
            paragraphs.Add(SecHead("Languages"));
            paragraphs.Add(P(
                string.Join("  •  ", langs.Select(l => $"{S(l["name"])} ({S(l["proficiency"])})")),
                size: 9, after: 80));
        }

        // ── Custom Sections ───────────────────────────────────────────────────
        foreach (var cs in Items(d.CustomSections).Where(x => HasText(x["title"]) || HasText(x["content"])))
        {
            paragraphs.Add(SecHead(S(cs["title"]).Length > 0 ? S(cs["title"]) : "Additional"));
            if (HasText(cs["content"])) paragraphs.Add(P(S(cs["content"]), size: 9, after: 80));
        }

        return DocxBuilder.Build(paragraphs, "Calibri", Sz(10));
    }

    // ── Naukri-safe DOCX renderer ─────────────────────────────────────────────

    private byte[] NaukriDocxFromDocument(ResumeDocument d)
    {
        var pi = d.PersonalInfo;
        var fullName = $"{S(pi["firstName"])} {S(pi["lastName"])}".Trim();
        if (fullName.Length == 0) fullName = "Resume";
        int Sz(double pt) => (int)Math.Round(pt * 2);

        var paragraphs = new List<DocxParagraph>();

        DocxParagraph Section(string title)
            => new DocxParagraph { SpacingBefore = 240, SpacingAfter = 80 }
                .Add(new DocxRun { Text = title.ToUpperInvariant(), Bold = true, Size = Sz(12), Font = "Arial" });

        DocxParagraph Body(string text, bool bold = false, bool italic = false)
            => new DocxParagraph { SpacingAfter = 60 }
                .Add(new DocxRun { Text = text, Bold = bold, Italic = italic, Size = Sz(10), Font = "Arial" });

        // Name
        paragraphs.Add(new DocxParagraph { SpacingAfter = 80 }
            .Add(new DocxRun { Text = fullName, Bold = true, Size = Sz(18), Font = "Arial" }));
        // Job title
        if (HasText(pi["jobTitle"])) paragraphs.Add(Body(S(pi["jobTitle"]), bold: true));
        // Contact
        var contacts = new[] { pi["email"], pi["phone"], pi["location"], pi["linkedinUrl"] }
            .Select(S).Where(s => s.Length > 0).ToList();
        if (contacts.Count > 0) paragraphs.Add(Body(string.Join(" | ", contacts)));
        // Divider
        paragraphs.Add(new DocxParagraph { SpacingAfter = 160 }
            .Add(new DocxRun { Text = new string('─', 60), Size = Sz(10), Font = "Arial" }));

        // Summary
        var summary = d.Summary["text"]?.ToString()?.Trim();
        if (!string.IsNullOrEmpty(summary))
        {
            paragraphs.Add(Section("Summary"));
            paragraphs.Add(Body(summary));
        }

        // Experience
        var exp = Items(d.Experience).Where(e => HasText(e["title"]) || HasText(e["company"])).ToList();
        if (exp.Count > 0)
        {
            paragraphs.Add(Section("Experience"));
            foreach (var e in exp)
            {
                var title = S(e["title"]);
                var company = S(e["company"]);
                var loc = S(e["location"]);
                var startDate = S(e["startDate"]);
                var isCurrent = e["isCurrent"]?.GetValue<bool?>() ?? false;
                var endDate = isCurrent ? "Present" : (S(e["endDate"]).Length > 0 ? S(e["endDate"]) : "Present");
                var dateStr = startDate.Length > 0 ? $"{startDate} - {endDate}" : "";

                if (title.Length > 0)
                    paragraphs.Add(new DocxParagraph { SpacingAfter = 40 }
                        .Add(new DocxRun { Text = title, Bold = true, Size = Sz(11), Font = "Arial" }));
                if (company.Length > 0 || dateStr.Length > 0)
                    paragraphs.Add(Body(string.Join("  |  ", new[] { company, loc, dateStr }.Where(x => x.Length > 0))));

                foreach (var b in Items(e["bullets"] ?? new JsonArray()))
                {
                    var bt = S(b["text"] ?? b);
                    if (bt.Length == 0) continue;
                    paragraphs.Add(new DocxParagraph { Bullet = true, SpacingAfter = 40 }
                        .Add(new DocxRun { Text = bt, Size = Sz(10), Font = "Arial" }));
                }
                paragraphs.Add(new DocxParagraph { SpacingAfter = 80 });
            }
        }

        // Education
        var edu = Items(d.Education).Where(e => HasText(e["institution"]) || HasText(e["degree"])).ToList();
        if (edu.Count > 0)
        {
            paragraphs.Add(Section("Education"));
            foreach (var e in edu)
            {
                var deg = string.Join(" ", new[] { S(e["degree"]), S(e["field"]) }.Where(x => x.Length > 0));
                var gpa = HasText(e["gpa"]) ? $" · GPA {S(e["gpa"])}" : "";
                var dateStr = string.Join(" - ", new[] { S(e["startDate"]), S(e["endDate"]) }.Where(x => x.Length > 0)) + gpa;
                if (deg.Length > 0)
                    paragraphs.Add(new DocxParagraph { SpacingAfter = 40 }
                        .Add(new DocxRun { Text = deg, Bold = true, Size = Sz(11), Font = "Arial" }));
                if (HasText(e["institution"]) || dateStr.Length > 0)
                    paragraphs.Add(Body(string.Join("  |  ", new[] { S(e["institution"]), dateStr }.Where(x => x.Length > 0))));
            }
        }

        // Skills
        var skills = Items(d.Skills).Where(g => JsonUtil.StringList(g["items"]).Any(x => !string.IsNullOrWhiteSpace(x))).ToList();
        if (skills.Count > 0)
        {
            paragraphs.Add(Section("Skills"));
            foreach (var g in skills)
            {
                var itemsStr = string.Join(", ", JsonUtil.StringList(g["items"]).Where(x => !string.IsNullOrWhiteSpace(x)));
                if (itemsStr.Length == 0) continue;
                paragraphs.Add(new DocxParagraph { SpacingAfter = 60 }
                    .Add(new DocxRun { Text = $"{S(g["category"])}: ", Bold = true, Size = Sz(10), Font = "Arial" })
                    .Add(new DocxRun { Text = itemsStr, Size = Sz(10), Font = "Arial" }));
            }
        }

        // Certifications
        var certs = Items(d.Certifications).Where(c => HasText(c["name"])).ToList();
        if (certs.Count > 0)
        {
            paragraphs.Add(Section("Certifications"));
            foreach (var c in certs)
            {
                var parts = string.Join(" - ", new[] { S(c["name"]), S(c["issuer"]) }.Where(x => x.Length > 0));
                var date = S(c["date"]);
                paragraphs.Add(Body(date.Length > 0 ? $"{parts} ({date})" : parts));
            }
        }

        // Projects
        var projects = Items(d.Projects).Where(p => HasText(p["name"])).ToList();
        if (projects.Count > 0)
        {
            paragraphs.Add(Section("Projects"));
            foreach (var pr in projects)
            {
                paragraphs.Add(new DocxParagraph { SpacingAfter = 40 }
                    .Add(new DocxRun { Text = S(pr["name"]), Bold = true, Size = Sz(11), Font = "Arial" }));
                if (HasText(pr["description"])) paragraphs.Add(Body(S(pr["description"])));
            }
        }

        // Languages
        var langs = Items(d.Languages).Where(l => HasText(l["name"])).ToList();
        if (langs.Count > 0)
        {
            paragraphs.Add(Section("Languages"));
            paragraphs.Add(Body(string.Join(" | ", langs.Select(l => $"{S(l["name"])} ({S(l["proficiency"])})"))));
        }

        // Custom Sections
        foreach (var cs in Items(d.CustomSections).Where(x => HasText(x["title"]) || HasText(x["content"])))
        {
            paragraphs.Add(Section(S(cs["title"]).Length > 0 ? S(cs["title"]) : "Additional"));
            if (HasText(cs["content"])) paragraphs.Add(Body(S(cs["content"])));
        }

        return DocxBuilder.Build(paragraphs, "Arial", Sz(10));
    }
}
