using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Mvc;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Modules.Auth;
using ResumeAnalyzer.Api.Modules.Billing;

namespace ResumeAnalyzer.Api.Modules.ResumeModule;

public class ExportDocxDto
{
    [Required] public string ResumeId { get; set; } = "";
    [Required] public string CandidateName { get; set; } = "";
    [Required] public List<TailoredSection> Sections { get; set; } = new();
    public string? Template { get; set; }
}

[ApiController]
[Route("resume")]
public class ResumeExportController : ControllerBase
{
    private const string DocxMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

    private readonly PdfExportService _pdfExportService;
    private readonly PlanService _plans;

    public ResumeExportController(PdfExportService pdfExportService, PlanService plans)
    {
        _pdfExportService = pdfExportService;
        _plans = plans;
    }

    private TailorResult ToResult(ExportDocxDto dto) => new()
    {
        ResumeId = dto.ResumeId,
        CandidateName = dto.CandidateName,
        Sections = dto.Sections,
    };

    private static long Now() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    [HttpPost("export/docx")]
    public IActionResult ExportDocx([FromBody] ExportDocxDto dto)
    {
        var buffer = _pdfExportService.ExportTailoredDocx(ToResult(dto), dto.Template);
        return File(buffer, DocxMime, $"tailored_resume_{Now()}.docx");
    }

    [HttpPost("export/naukri-docx")]
    public IActionResult ExportNaukriDocx([FromBody] ExportDocxDto dto)
    {
        var buffer = _pdfExportService.ExportTailoredNaukriDocx(ToResult(dto));
        return File(buffer, DocxMime, $"naukri_resume_{Now()}.docx");
    }

    [HttpPost("export/pdf")]
    public IActionResult ExportPdf([FromBody] ExportDocxDto dto)
    {
        var buffer = _pdfExportService.ExportTailoredPdf(ToResult(dto));
        return File(buffer, "application/pdf", $"tailored_resume_{Now()}.pdf");
    }

    [HttpPost("documents/{id}/export/pdf")]
    [AuthGuard]
    public async Task<IActionResult> ExportDocumentPdf(string id)
    {
        var userId = HttpContext.RequiredUser().Id;
        await _plans.EnsureAndConsume(userId, UsageMetrics.Export);   // 402 for free tier
        var buffer = await _pdfExportService.ExportDocumentPdf(id, userId);
        return File(buffer, "application/pdf", $"resume_{Now()}.pdf");
    }

    [HttpPost("documents/{id}/export/docx")]
    [AuthGuard]
    public async Task<IActionResult> ExportDocumentDocx(string id)
    {
        var userId = HttpContext.RequiredUser().Id;
        await _plans.EnsureAndConsume(userId, UsageMetrics.Export);
        var buffer = await _pdfExportService.ExportDocumentDocx(id, userId);
        return File(buffer, DocxMime, $"resume_{Now()}.docx");
    }

    [HttpPost("documents/{id}/export/naukri")]
    [AuthGuard]
    public async Task<IActionResult> ExportDocumentNaukri(string id)
    {
        var userId = HttpContext.RequiredUser().Id;
        await _plans.EnsureAndConsume(userId, UsageMetrics.Export);
        var buffer = await _pdfExportService.ExportDocumentNaukriDocx(id, userId);
        return File(buffer, DocxMime, $"naukri_resume_{Now()}.docx");
    }
}
