using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Core;
using ResumeAnalyzer.Api.Data;
using ResumeAnalyzer.Api.Integrations;

namespace ResumeAnalyzer.Api.Modules.ResumeModule;

public class ExtractResumeResult
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Email { get; set; }
    public string? Phone { get; set; }
    public string? Location { get; set; }
    public string? Summary { get; set; }
    public string? Experience { get; set; }
    public List<string> Skills { get; set; } = new();

    /// <summary>NestJS response shape: { statusCode, message, data: {...} }.</summary>
    public object ToResponse() => new
    {
        statusCode = 200,
        message = "Resume parsed successfully",
        data = new
        {
            id = Id,
            name = Name,
            email = Email,
            phone = Phone,
            location = Location,
            summary = Summary,
            experience = Experience,
            skills = Skills,
            skillCount = Skills.Count,
        },
    };
}

/// <summary>Port of backend/src/modules/resume/resume.service.ts.</summary>
public class ResumeService
{
    private static readonly string[] ValidLevels = { "intern", "junior", "mid", "senior", "lead", "principal" };

    private readonly AiService _ai;
    private readonly AppDbContext _db;
    private readonly NativePdfExtractor _pdf;
    private readonly ILogger<ResumeService> _logger;

    public ResumeService(AiService ai, AppDbContext db, NativePdfExtractor pdf, ILogger<ResumeService> logger)
    {
        _ai = ai;
        _db = db;
        _pdf = pdf;
        _logger = logger;
    }

    public async Task<ExtractResumeResult> ExtractResume(IFormFile file, string? userId, string? sessionId)
    {
        if (string.IsNullOrWhiteSpace(userId) && string.IsNullOrWhiteSpace(sessionId))
            throw new UnauthorizedException("An authenticated user or active guest session is required");

        // ── Step 1: Extract raw text using native PdfPig ──────────────────────
        var rawText = await ExtractPdfText(file);

        if (string.IsNullOrWhiteSpace(rawText) || rawText.Trim().Length < 50)
            throw new BadRequestException("Could not extract readable text from the PDF.");

        // ── Step 2: Parse structured data via llama3 ──────────────────────────
        var safeText = Sanitize(rawText);

        var prompt = $@"You are a professional resume parser. Extract structured data from the resume text below.

## Context
Resume (raw text):
{safeText.Substring(0, Math.Min(safeText.Length, 6000))}

## Task
Extract each field precisely. Use null for any field you cannot find — do not guess or hallucinate values.

## Format
Return ONLY this JSON object (no markdown fences, no extra text):
{{
  ""name"": ""Full legal name of the candidate (required)"",
  ""email"": ""Email address or null"",
  ""phone"": ""Phone number with country code if present, or null"",
  ""location"": ""City + State/Country or null"",
  ""summary"": ""2–3 sentence professional summary based strictly on the resume content"",
  ""experience"": ""Total years of professional work experience as a string, e.g. '5 years' or '3+ years'"",
  ""seniorityLevel"": ""One of: intern | junior | mid | senior | lead | principal — inferred from title and years"",
  ""skills"": [""Up to 25 specific technical or domain skills — NO soft skills like 'communication', NO generic words like 'experience' or 'proficiency'""],
  ""languages"": [""Programming or spoken languages found in the resume""],
  ""education"": ""Highest degree + institution, e.g. 'B.Tech Computer Science, IIT Bombay' or null""
}}";

        var parsed = await _ai.Generate(AiModels.Parser, prompt);

        // ── Validate parsed data ──────────────────────────────────────────────
        var name = parsed?["name"]?.ToString();
        if (string.IsNullOrWhiteSpace(name) || name.Trim().Length < 2)
            throw new BadRequestException("Could not extract candidate name from resume");

        var skills = JsonUtil.StringList(parsed?["skills"]);
        if (skills.Count == 0)
            throw new BadRequestException("Could not extract any skills from resume");

        // ── Step 3: Save to DB ────────────────────────────────────────────────
        var seniority = parsed?["seniorityLevel"]?.ToString() ?? "";
        var skillsCapped = skills.Take(25).ToList();

        var saved = new Data.Resume
        {
            UserId = userId,
            SessionId = sessionId,
            FileName = file.FileName,
            FileSize = (int)file.Length,
            MimeType = file.ContentType ?? "application/pdf",
            Name = name,
            Email = JsonUtil.StrOrNull(parsed, "email"),
            Phone = JsonUtil.StrOrNull(parsed, "phone"),
            Location = JsonUtil.StrOrNull(parsed, "location"),
            Summary = JsonUtil.StrOrNull(parsed, "summary"),
            Experience = parsed?["experience"]?.ToString() ?? "",
            SeniorityLevel = ValidLevels.Contains(seniority) ? seniority : "mid",
            Skills = new JsonArray(skillsCapped.Select(s => JsonValue.Create(s)).ToArray()),
            RawText = safeText,
        };
        _db.Resumes.Add(saved);
        await _db.SaveChangesAsync();

        _logger.LogInformation("[Resume] parsed id={Id} skills={Count}", saved.Id, skillsCapped.Count);

        return new ExtractResumeResult
        {
            Id = saved.Id,
            Name = saved.Name ?? "Unknown",
            Email = saved.Email,
            Phone = saved.Phone,
            Location = saved.Location,
            Summary = saved.Summary,
            Experience = saved.Experience,
            Skills = skillsCapped,
        };
    }

    public async Task<Resume> GetParsedResume(string resumeId, string? userId, string? sessionId)
    {
        var resume = await _db.Resumes.AsNoTracking().FirstOrDefaultAsync(candidate => candidate.Id == resumeId);
        if (resume == null) throw new NotFoundException("Resume not found");

        var belongsToUser = !string.IsNullOrWhiteSpace(userId) && resume.UserId == userId;
        var belongsToSession = !string.IsNullOrWhiteSpace(sessionId) && resume.SessionId == sessionId;
        if (!belongsToUser && !belongsToSession) throw new ForbiddenException("Access denied");
        return resume;
    }

    // ── Sanitize raw text before passing to Ollama ────────────────────────────
    // Strips common prompt-injection patterns so a malicious resume cannot
    // hijack the LLM's output.

    public static string Sanitize(string text)
    {
        text = Regex.Replace(text, @"ignore\s+(all\s+)?(previous\s+|prior\s+)?instructions?", "[REMOVED]", RegexOptions.IgnoreCase);
        text = Regex.Replace(text, @"forget\s+(everything|all|prior)", "[REMOVED]", RegexOptions.IgnoreCase);
        text = Regex.Replace(text, @"you\s+are\s+now\s+", "[REMOVED]", RegexOptions.IgnoreCase);
        text = Regex.Replace(text, @"act\s+as\s+(a\s+)?", "[REMOVED]", RegexOptions.IgnoreCase);
        text = Regex.Replace(text, @"new\s+prompt\s*:", "[REMOVED]", RegexOptions.IgnoreCase);
        text = Regex.Replace(text, @"system\s*:\s*", "[REMOVED]", RegexOptions.IgnoreCase);
        // Markdown/code fences that can confuse JSON parsing
        text = Regex.Replace(text, "```[\\s\\S]*?```", "");
        text = Regex.Replace(text, "`{1,2}[^`]*`{1,2}", "");
        // Repeated separators used as injection delimiters
        text = Regex.Replace(text, @"[-=*#]{8,}", "---");
        // Null bytes / control characters
        text = Regex.Replace(text, @"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "");
        return text;
    }

    public async Task<object> GetUserResumes(string userId)
    {
        var rows = await _db.Resumes.AsNoTracking()
            .Where(r => r.UserId == userId)
            .OrderByDescending(r => r.CreatedAt)
            .Take(20)
            .ToListAsync();

        return rows.Select(r =>
        {
            var skills = JsonUtil.StringList(r.Skills);
            return new
            {
                id = r.Id,
                fileName = r.FileName,
                name = r.Name,
                seniorityLevel = r.SeniorityLevel,
                skills = skills.Take(8).ToList(),
                skillCount = skills.Count,
                createdAt = r.CreatedAt,
            };
        }).ToList();
    }

    // ── Native PDF extraction ─────────────────────────────────────────────────

    private async Task<string> ExtractPdfText(IFormFile file)
    {
        try
        {
            await using var stream = file.OpenReadStream();
            return await _pdf.ExtractTextAsync(stream);
        }
        catch (Exception ex)
        {
            _logger.LogWarning("[Resume] Native PDF extraction failed: {Message}", ex.Message);
            if (ex is BadRequestException) throw;
            throw new BadRequestException("PDF parsing failed. Ensure the file is a valid, readable PDF.");
        }
    }
}
