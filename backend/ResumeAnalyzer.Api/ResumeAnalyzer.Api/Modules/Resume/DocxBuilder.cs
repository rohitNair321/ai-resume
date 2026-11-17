using DocumentFormat.OpenXml;
using DocumentFormat.OpenXml.Packaging;
using DocumentFormat.OpenXml.Wordprocessing;

namespace ResumeAnalyzer.Api.Modules.ResumeModule;

// Minimal DOCX composer replacing the `docx` npm package.
// Sizes are half-points, spacing values are twentieths of a point,
// border sizes are eighths of a point — same units the Nest code used.

public class DocxRun
{
    public string Text { get; set; } = "";
    public bool Bold { get; set; }
    public bool Italic { get; set; }
    public int Size { get; set; } = 20;          // half-points
    public string? Color { get; set; }           // hex without '#'
    public string? Font { get; set; }
}

public class DocxParagraph
{
    public List<DocxRun> Runs { get; } = new();
    public bool Bullet { get; set; }
    public int SpacingBefore { get; set; }
    public int SpacingAfter { get; set; } = 80;
    public bool Center { get; set; }
    public (int Size, string Color)? BottomBorder { get; set; }

    public DocxParagraph Add(DocxRun run) { Runs.Add(run); return this; }
}

public static class DocxBuilder
{
    public static byte[] Build(IEnumerable<DocxParagraph> paragraphs, string defaultFont = "Calibri", int defaultSize = 20)
    {
        using var ms = new MemoryStream();
        using (var doc = WordprocessingDocument.Create(ms, WordprocessingDocumentType.Document))
        {
            var main = doc.AddMainDocumentPart();
            main.Document = new Document();
            var body = new Body();
            main.Document.Append(body);

            AddNumberingPart(main);
            AddStylesPart(main, defaultFont, defaultSize);

            foreach (var p in paragraphs)
            {
                body.Append(ToOpenXml(p, defaultFont, defaultSize));
            }

            main.Document.Save();
        }
        return ms.ToArray();
    }

    private static Paragraph ToOpenXml(DocxParagraph p, string defaultFont, int defaultSize)
    {
        var props = new ParagraphProperties();

        if (p.Bullet)
        {
            props.Append(new NumberingProperties(
                new NumberingLevelReference { Val = 0 },
                new NumberingId { Val = 1 }));
            props.Append(new Indentation { Left = "720", Hanging = "360" });
        }

        if (p.Center) props.Append(new Justification { Val = JustificationValues.Center });

        props.Append(new SpacingBetweenLines
        {
            Before = p.SpacingBefore.ToString(),
            After = p.SpacingAfter.ToString(),
        });

        if (p.BottomBorder is { } bb)
        {
            props.Append(new ParagraphBorders(new BottomBorder
            {
                Val = BorderValues.Single,
                Size = (uint)bb.Size,
                Color = bb.Color.Replace("#", ""),
            }));
        }

        var paragraph = new Paragraph(props);

        foreach (var r in p.Runs)
        {
            var runProps = new RunProperties();
            var font = r.Font ?? defaultFont;
            runProps.Append(new RunFonts { Ascii = font, HighAnsi = font, ComplexScript = font });
            if (r.Bold) runProps.Append(new Bold());
            if (r.Italic) runProps.Append(new Italic());
            runProps.Append(new FontSize { Val = (r.Size > 0 ? r.Size : defaultSize).ToString() });
            if (!string.IsNullOrEmpty(r.Color))
                runProps.Append(new Color { Val = r.Color.Replace("#", "") });

            paragraph.Append(new Run(runProps, new Text(r.Text) { Space = SpaceProcessingModeValues.Preserve }));
        }

        return paragraph;
    }

    private static void AddNumberingPart(MainDocumentPart main)
    {
        var numberingPart = main.AddNewPart<NumberingDefinitionsPart>();
        numberingPart.Numbering = new Numbering(
            new AbstractNum(
                new Level(
                    new NumberingFormat { Val = NumberFormatValues.Bullet },
                    new LevelText { Val = "•" },
                    new LevelJustification { Val = LevelJustificationValues.Left },
                    new PreviousParagraphProperties(new Indentation { Left = "720", Hanging = "360" }))
                { LevelIndex = 0 })
            { AbstractNumberId = 1 },
            new NumberingInstance(new AbstractNumId { Val = 1 }) { NumberID = 1 });
        numberingPart.Numbering.Save();
    }

    private static void AddStylesPart(MainDocumentPart main, string defaultFont, int defaultSize)
    {
        var stylesPart = main.AddNewPart<StyleDefinitionsPart>();
        stylesPart.Styles = new Styles(
            new DocDefaults(
                new RunPropertiesDefault(
                    new RunPropertiesBaseStyle(
                        new RunFonts { Ascii = defaultFont, HighAnsi = defaultFont },
                        new FontSize { Val = defaultSize.ToString() }))));
        stylesPart.Styles.Save();
    }
}
