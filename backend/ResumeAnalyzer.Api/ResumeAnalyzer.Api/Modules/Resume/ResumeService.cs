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
    public const int MaxResumesPerUser = 3;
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

    private static readonly string[] ResumeSignalKeywords =
    {
        "experience", "education", "skills", "projects", "work history", "employment",
        "professional summary", "career objective", "certifications", "internship",
        "responsibilities", "achievements", "curriculum vitae", "resume",
        "b.tech", "b.e.", "b.sc", "b.s.", "m.tech", "m.s.", "mba", "bachelor", "master",
        "university", "college", "linkedin", "github", "technologies", "technical skills",
    };

    private static readonly (string Label, string[] Cues)[] NonResumeCategories =
    {
        ("an invoice or receipt", new[] { "invoice number", "invoice #", "tax invoice", "bill to", "subtotal", "amount due", "gstin", "payment due", "receipt #", "order total", "grand total" }),
        ("a user manual or guide", new[] { "table of contents", "user manual", "quick start guide", "qa tester guide", "troubleshooting", "chapter 1", "installation guide", "step-by-step guide", "known limitations" }),
        ("a financial or legal document", new[] { "terms and conditions", "privacy policy", "account statement", "opening balance", "closing balance", "hereby agrees", "whereas", "indemnify" }),
        ("a travel ticket or itinerary", new[] { "boarding pass", "pnr", "flight number", "passenger name", "seat number", "e-ticket", "departure gate", "check-in baggage" }),
    };

    /// <summary>
    /// Fast deterministic pre-check (0 LLM tokens) for obvious non-resume PDFs.
    /// Returns a friendly rejection message ONLY when multiple non-resume cues appear
    /// alongside at most 1 resume signal — preventing false positives on real resumes
    /// that happen to mention building an invoicing system or writing user manuals.
    /// </summary>
    public static string? DetectObviousNonResume(string? rawText)
    {
        if (string.IsNullOrWhiteSpace(rawText)) return null;
        var lower = rawText.ToLowerInvariant();

        var resumeSignals = 0;
        foreach (var kw in ResumeSignalKeywords)
        {
            if (lower.Contains(kw, StringComparison.Ordinal))
            {
                resumeSignals++;
                if (resumeSignals >= 2) return null; // Looks like a resume — let LLM parse normally
            }
        }

        foreach (var (label, cues) in NonResumeCategories)
        {
            var hits = 0;
            foreach (var cue in cues)
            {
                if (lower.Contains(cue, StringComparison.Ordinal)) hits++;
            }
            if (hits >= 2)
            {
                return $"This PDF doesn't look like a resume (it appears to be {label}). Please upload your CV or resume PDF.";
            }
        }

        return null;
    }

    /// <summary>
    /// Validates the LLM's structured resume JSON, rejecting non-resume documents
    /// and incomplete parses with clear, user-friendly HTTP 400 messages.
    /// </summary>
    public static (string Name, List<string> Skills) ValidateParsedResume(JsonNode? parsed)
    {
        var isResumeNode = parsed?["isResume"];
        var isResume = true;
        if (isResumeNode != null)
        {
            var raw = isResumeNode.ToString().Trim().ToLowerInvariant();
            if (raw == "false" || raw == "0" || raw == "no") isResume = false;
        }

        if (!isResume)
        {
            var docType = parsed?["documentType"]?.ToString()?.Trim();
            var reason = parsed?["notResumeReason"]?.ToString()?.Trim();
            if (!string.IsNullOrWhiteSpace(docType) && !docType.Equals("other", StringComparison.OrdinalIgnoreCase))
                throw new BadRequestException($"This PDF doesn't look like a resume (detected: {docType}). Please upload your CV or resume PDF.");
            if (!string.IsNullOrWhiteSpace(reason))
                throw new BadRequestException($"This PDF doesn't look like a resume — {reason} Please upload your CV or resume PDF.");
            throw new BadRequestException("This PDF doesn't look like a resume or CV. Please upload your resume PDF and try again.");
        }

        var name = parsed?["name"]?.ToString()?.Trim();
        var skills = JsonUtil.StringList(parsed?["skills"]);

        if (string.IsNullOrWhiteSpace(name) || name.Length < 2 || skills.Count == 0)
        {
            throw new BadRequestException(
                "We couldn't find resume details (candidate name and skills) in this PDF. Please make sure you uploaded a valid resume/CV PDF.");
        }

        return (name, skills);
    }

    public async Task<ExtractResumeResult> ExtractResume(IFormFile file, string? userId, string? sessionId)
    {
        if (string.IsNullOrWhiteSpace(userId) && string.IsNullOrWhiteSpace(sessionId))
            throw new UnauthorizedException("An authenticated user or active guest session is required");

        if (!string.IsNullOrWhiteSpace(userId))
        {
            var savedCount = await _db.Resumes.AsNoTracking().CountAsync(r => r.UserId == userId);
            if (savedCount >= MaxResumesPerUser)
            {
                throw new ConflictException(
                    $"You can keep up to {MaxResumesPerUser} saved resumes. Delete an older resume to upload a new one — or pick one of your existing resumes below to analyze against a new job description.");
            }
        }

        // ── Step 1: Extract raw text using native PdfPig ──────────────────────
        var rawText = await ExtractPdfText(file);

        if (string.IsNullOrWhiteSpace(rawText) || rawText.Trim().Length < 50)
            throw new BadRequestException(
                "This PDF has no readable text (it may be a scanned image or blank file). Please upload a text-based resume PDF.");

        // Tier 1 (0 LLM tokens): reject obvious non-resume PDFs before calling the LLM.
        var nonResumeError = DetectObviousNonResume(rawText);
        if (nonResumeError != null)
        {
            _logger.LogInformation("[Resume] Rejected obvious non-resume PDF file={File}: {Reason}", file.FileName, nonResumeError);
            throw new BadRequestException(nonResumeError);
        }

        // ── Step 2: Classify & parse structured data via LLM ──────────────────
        var safeText = Sanitize(rawText);

        var prompt = $@"You are a professional resume parser. First verify whether the document below is actually a personal resume/CV, and if so, extract structured data.

## Context
Document (raw text):
{safeText.Substring(0, Math.Min(safeText.Length, 6000))}

## Task
1. Determine if this document is a personal resume/CV (`isResume`: true or false).
   - Return `isResume: false` if it is a user manual, invoice, receipt, book, article, job description, bank statement, ticket, slide deck, or any non-resume document.
2. If `isResume` is true, extract each field precisely. Use null for any field you cannot find — do not guess or hallucinate values.

## Format
Return ONLY this JSON object (no markdown fences, no extra text):
{{
  ""isResume"": true,
  ""documentType"": ""resume (or if not a resume: invoice | user manual | article | certificate | job description | book | other)"",
  ""notResumeReason"": ""Empty string if isResume is true; otherwise a short 1-sentence explanation"",
  ""name"": ""Full legal name of the candidate (or null if not a resume)"",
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

        // ── Tier 2 Validate parsed data (throws HTTP 400 if non-resume) ───────
        var (name, skills) = ValidateParsedResume(parsed);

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

    /// <summary>
    /// Deletes a saved resume owned by the user along with its dependent question sets,
    /// job evaluations, pipeline sessions, and gap analyses, while safely clearing
    /// references on chat/interview/roadmap records.
    /// </summary>
    public async Task DeleteUserResume(string resumeId, string userId, CancellationToken ct = default)
    {
        var resume = await _db.Resumes.FirstOrDefaultAsync(r => r.Id == resumeId && r.UserId == userId, ct)
            ?? throw new NotFoundException("Resume not found");

        await using var tx = await _db.Database.BeginTransactionAsync(ct);

        var gapIds = await _db.GapAnalyses
            .Where(g => g.ResumeId == resumeId && (g.UserId == userId || g.UserId == null))
            .Select(g => g.Id)
            .ToListAsync(ct);
        if (gapIds.Count > 0)
        {
            var practiceIds = await _db.GapPracticeSessions
                .Where(p => gapIds.Contains(p.GapAnalysisId))
                .Select(p => p.Id)
                .ToListAsync(ct);
            if (practiceIds.Count > 0)
            {
                await _db.GapAnswers.Where(a => practiceIds.Contains(a.PracticeSessionId)).ExecuteDeleteAsync(ct);
                await _db.GapPracticeSessions.Where(p => practiceIds.Contains(p.Id)).ExecuteDeleteAsync(ct);
            }
            await _db.ChatSessions
                .Where(c => c.UserId == userId && c.GapAnalysisId != null && gapIds.Contains(c.GapAnalysisId))
                .ExecuteUpdateAsync(s => s.SetProperty(c => c.GapAnalysisId, (string?)null), ct);
            await _db.GapAnalyses.Where(g => gapIds.Contains(g.Id)).ExecuteDeleteAsync(ct);
        }

        await _db.ChatSessions
            .Where(c => c.UserId == userId && c.ResumeId == resumeId)
            .ExecuteUpdateAsync(s => s.SetProperty(c => c.ResumeId, (string?)null), ct);
        await _db.InterviewSessions
            .Where(i => i.UserId == userId && i.ResumeId == resumeId)
            .ExecuteUpdateAsync(s => s.SetProperty(i => i.ResumeId, (string?)null), ct);
        await _db.PrepRoadmaps
            .Where(p => p.UserId == userId && p.ResumeId == resumeId)
            .ExecuteUpdateAsync(s => s.SetProperty(p => p.ResumeId, (string?)null), ct);

        await _db.PipelineSessions.Where(p => p.ResumeId == resumeId && (p.UserId == userId || p.UserId == null)).ExecuteDeleteAsync(ct);
        await _db.QuestionSets.Where(q => q.ResumeId == resumeId).ExecuteDeleteAsync(ct);
        await _db.JobEvaluations.Where(j => j.ResumeId == resumeId).ExecuteDeleteAsync(ct);
        _db.Resumes.Remove(resume);
        await _db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        _logger.LogInformation("[Resume] deleted id={Id} userId={UserId}", resumeId, userId);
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
