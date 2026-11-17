using System.Text;
using ResumeAnalyzer.Api.Common;
using UglyToad.PdfPig;
using UglyToad.PdfPig.DocumentLayoutAnalysis.PageSegmenter;
using UglyToad.PdfPig.DocumentLayoutAnalysis.ReadingOrderDetector;
using UglyToad.PdfPig.DocumentLayoutAnalysis.WordExtractor;

namespace ResumeAnalyzer.Api.Integrations;

/// <summary>Extracts bounded PDF uploads using PdfPig's layout-aware reading order.</summary>
public sealed class NativePdfExtractor
{
    public const int MaxFileBytes = 5 * 1024 * 1024;
    private static ReadOnlySpan<byte> PdfSignature => "%PDF-"u8;

    public async Task<string> ExtractTextAsync(Stream input, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(input);
        using var output = new MemoryStream();
        var buffer = new byte[81920];
        int read;
        while ((read = await input.ReadAsync(buffer.AsMemory(), cancellationToken)) > 0)
        {
            if (output.Length + read > MaxFileBytes)
                throw new BadRequestException("PDF files must be 5 MB or smaller");
            await output.WriteAsync(buffer.AsMemory(0, read), cancellationToken);
        }

        return ExtractText(output.ToArray());
    }

    public string ExtractText(byte[] pdfBytes)
    {
        ArgumentNullException.ThrowIfNull(pdfBytes);
        if (pdfBytes.Length < PdfSignature.Length || pdfBytes.Length > MaxFileBytes ||
            !pdfBytes.AsSpan(0, PdfSignature.Length).SequenceEqual(PdfSignature))
            throw new BadRequestException("Upload a valid PDF file up to 5 MB");

        using var stream = new MemoryStream(pdfBytes, writable: false);
        using var document = PdfDocument.Open(stream);
        var output = new StringBuilder();
        var wordExtractor = NearestNeighbourWordExtractor.Instance;
        var pageSegmenter = DocstrumBoundingBoxes.Instance;
        var readingOrder = UnsupervisedReadingOrderDetector.Instance;

        foreach (var page in document.GetPages())
        {
            var words = wordExtractor.GetWords(page.Letters);
            var blocks = pageSegmenter.GetBlocks(words);
            foreach (var block in readingOrder.Get(blocks))
            {
                var text = block.Text.Trim();
                if (text.Length == 0) continue;
                if (output.Length > 0) output.AppendLine();
                output.AppendLine(text);
            }
        }

        return output.ToString().Trim();
    }
}
