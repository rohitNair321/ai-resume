using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Core;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.ResumeModule;

public class CreateResumeDocumentDto
{
    public string? Title { get; set; }
    public string? Template { get; set; }
    public string? ResumeId { get; set; }
    public string? TargetJobDescription { get; set; }
}

public class UpdateResumeDocumentDto
{
    public string? Title { get; set; }
    public string? Template { get; set; }
    public string? ColorScheme { get; set; }
    public JsonNode? PersonalInfo { get; set; }
    public JsonNode? Summary { get; set; }
    public JsonNode? Experience { get; set; }
    public JsonNode? Education { get; set; }
    public JsonNode? Skills { get; set; }
    public JsonNode? Certifications { get; set; }
    public JsonNode? Projects { get; set; }
    public JsonNode? Languages { get; set; }
    public JsonNode? CustomSections { get; set; }
    public string? TargetJobDescription { get; set; }
}

/// <summary>
/// Port of backend/src/modules/resume/resume-document.service.ts.
/// Note: the Prisma raw-SQL colorScheme workaround is gone — EF maps the column directly.
/// </summary>
public class ResumeDocumentService
{
    private readonly AppDbContext _db;
    private readonly AiService _ai;
    private readonly AtsService _atsService;
    private readonly ILogger<ResumeDocumentService> _logger;

    public ResumeDocumentService(AppDbContext db, AiService ai, AtsService atsService, ILogger<ResumeDocumentService> logger)
    {
        _db = db;
        _ai = ai;
        _atsService = atsService;
        _logger = logger;
    }

    // ── RB-1: CRUD ────────────────────────────────────────────────────────────

    public async Task<ResumeDocument> CreateDocument(string userId, CreateResumeDocumentDto dto)
    {
        var doc = new ResumeDocument
        {
            UserId = userId,
            ResumeId = dto.ResumeId,
            Title = dto.Title ?? "Untitled Resume",
            Template = dto.Template ?? "classic",
            TargetJobDescription = dto.TargetJobDescription,
        };
        _db.ResumeDocuments.Add(doc);
        await _db.SaveChangesAsync();
        return doc;
    }

    public async Task<ResumeDocument> GetDocument(string id, string userId)
    {
        var doc = await _db.ResumeDocuments.FirstOrDefaultAsync(d => d.Id == id && d.UserId == userId);
        if (doc == null) throw new NotFoundException("Resume document not found");
        return doc;
    }

    public async Task<object> ListDocuments(string userId)
    {
        return await _db.ResumeDocuments.AsNoTracking()
            .Where(d => d.UserId == userId)
            .OrderByDescending(d => d.UpdatedAt)
            .Take(20)
            .Select(d => new
            {
                id = d.Id,
                title = d.Title,
                template = d.Template,
                atsScore = d.AtsScore,
                createdAt = d.CreatedAt,
                updatedAt = d.UpdatedAt,
            })
            .ToListAsync();
    }

    public async Task<ResumeDocument> UpdateDocument(string id, string userId, UpdateResumeDocumentDto dto)
    {
        await AssertOwnership(id, userId);

        var doc = await _db.ResumeDocuments.FirstAsync(d => d.Id == id);
        if (dto.Title != null) doc.Title = dto.Title;
        if (dto.Template != null) doc.Template = dto.Template;
        if (dto.ColorScheme != null)
        {
            var color = dto.ColorScheme.Trim();
            if (!System.Text.RegularExpressions.Regex.IsMatch(color, @"^#[0-9a-fA-F]{6}$"))
                throw new BadRequestException("ColorScheme must be a valid 6-digit hex color (e.g. #22c55e)");
            doc.ColorScheme = color;
        }
        if (dto.PersonalInfo != null) doc.PersonalInfo = dto.PersonalInfo.DeepClone();
        if (dto.Summary != null) doc.Summary = dto.Summary.DeepClone();
        if (dto.Experience != null) doc.Experience = dto.Experience.DeepClone();
        if (dto.Education != null) doc.Education = dto.Education.DeepClone();
        if (dto.Skills != null) doc.Skills = dto.Skills.DeepClone();
        if (dto.Certifications != null) doc.Certifications = dto.Certifications.DeepClone();
        if (dto.Projects != null) doc.Projects = dto.Projects.DeepClone();
        if (dto.Languages != null) doc.Languages = dto.Languages.DeepClone();
        if (dto.CustomSections != null) doc.CustomSections = dto.CustomSections.DeepClone();
        if (dto.TargetJobDescription != null) doc.TargetJobDescription = dto.TargetJobDescription;
        await _db.SaveChangesAsync();

        // Snapshot every 5 saves (approximated by checking version count mod 5)
        var count = await _db.ResumeDocumentVersions.CountAsync(v => v.DocumentId == id);
        if (count % 5 == 4)
        {
            try { await CreateVersion(id, doc); }
            catch (Exception e) { _logger.LogWarning("[ResumeDoc] snapshot failed: {Msg}", e.Message); }
        }

        return doc;
    }

    public async Task DeleteDocument(string id, string userId)
    {
        await AssertOwnership(id, userId);
        await _db.ResumeDocumentVersions.Where(v => v.DocumentId == id).ExecuteDeleteAsync();
        await _db.ResumeDocuments.Where(d => d.Id == id).ExecuteDeleteAsync();
    }

    public async Task<object> ListVersions(string documentId, string userId)
    {
        await AssertOwnership(documentId, userId);
        return await _db.ResumeDocumentVersions.AsNoTracking()
            .Where(v => v.DocumentId == documentId)
            .OrderByDescending(v => v.VersionNumber)
            .Take(10)
            .Select(v => new { id = v.Id, versionNumber = v.VersionNumber, label = v.Label, createdAt = v.CreatedAt })
            .ToListAsync();
    }

    public async Task<ResumeDocument> RestoreVersion(string documentId, string versionId, string userId)
    {
        await AssertOwnership(documentId, userId);
        var version = await _db.ResumeDocumentVersions.AsNoTracking()
            .FirstOrDefaultAsync(v => v.Id == versionId && v.DocumentId == documentId);
        if (version == null) throw new NotFoundException("Version not found");

        var snap = version.Snapshot;
        var doc = await _db.ResumeDocuments.FirstAsync(d => d.Id == documentId);
        doc.Title = snap["title"]?.ToString() ?? doc.Title;
        doc.Template = snap["template"]?.ToString() ?? doc.Template;
        doc.PersonalInfo = snap["personalInfo"]?.DeepClone() ?? doc.PersonalInfo;
        doc.Summary = snap["summary"]?.DeepClone() ?? doc.Summary;
        doc.Experience = snap["experience"]?.DeepClone() ?? doc.Experience;
        doc.Education = snap["education"]?.DeepClone() ?? doc.Education;
        doc.Skills = snap["skills"]?.DeepClone() ?? doc.Skills;
        doc.Certifications = snap["certifications"]?.DeepClone() ?? doc.Certifications;
        doc.Projects = snap["projects"]?.DeepClone() ?? doc.Projects;
        doc.Languages = snap["languages"]?.DeepClone() ?? doc.Languages;
        doc.CustomSections = snap["customSections"]?.DeepClone() ?? doc.CustomSections;
        await _db.SaveChangesAsync();
        return doc;
    }

    // ── RB-2: Import from parsed Resume ───────────────────────────────────────

    public async Task<ResumeDocument> ImportFromParsedResume(string resumeId, string userId, string? sessionId = null)
    {
        var resume = await _db.Resumes.AsNoTracking().FirstOrDefaultAsync(r => r.Id == resumeId);
        if (resume == null) throw new NotFoundException("Resume not found");
        var ownedByUser = !string.IsNullOrWhiteSpace(userId) && resume.UserId == userId;
        var ownedBySession = !string.IsNullOrWhiteSpace(sessionId) && resume.SessionId == sessionId;
        if (!ownedByUser && !ownedBySession)
            throw new ForbiddenException("Access denied");

        JsonNode? parsed = null;
        if (!string.IsNullOrWhiteSpace(resume.RawText))
        {
            var prompt = $@"You are a resume data extraction service. Extract builder-ready structured data using ONLY facts explicitly present in the resume. Do not infer missing dates, titles, metrics, or contact details. Use empty strings or empty arrays when data is absent.

RESUME:
<resume>
{resume.RawText}
</resume>

Return only JSON matching this strict shape. Every field is a string except the arrays. For isCurrent, return the string ""true"" or ""false"". Bullets must be strings. Do not omit the experience or education arrays; use empty arrays when absent:
{{
  ""personalInfo"": {{ ""firstName"": """", ""lastName"": """", ""jobTitle"": """", ""email"": """", ""phone"": """", ""location"": """" }},
  ""summary"": ""professional summary text"",
  ""skills"": [ {{ ""category"": ""Frontend|Backend|Databases|Cloud|Tools|Other"", ""items"": [""skill""] }} ],
  ""experience"": [ {{ ""company"": """", ""title"": """", ""location"": """", ""startDate"": """", ""endDate"": """", ""isCurrent"": ""false"", ""bullets"": [""actual accomplishment from the resume""] }} ],
  ""education"": [ {{ ""institution"": """", ""degree"": """", ""field"": """", ""startDate"": """", ""endDate"": """", ""gpa"": """" }} ]
}}";
            try
            {
                var spec = new JsonSchemaSpec { Name = "resumeImport" }
                    .Require("personalInfo", JsonSchemaSpec.JKind.Object)
                    .Require("summary", JsonSchemaSpec.JKind.String)
                    .RequireObjects("skills", new[] { "category" }, new[] { "items" })
                    .RequireObjects("experience",
                        new[] { "company", "title", "location", "startDate", "endDate", "isCurrent" },
                        new[] { "bullets" })
                    .RequireObjects("education",
                        new[] { "institution", "degree", "field", "startDate", "endDate", "gpa" },
                        Array.Empty<string>());
                parsed = await _ai.GenerateSchema(AiModels.Parser, prompt, spec, temperature: 0.1);
            }
            catch (Exception ex)
            {
                _logger.LogWarning("[ResumeDoc] structured import extraction failed for {ResumeId}: {Message}", resumeId, ex.Message);
            }
        }

        var sourceName = resume.Name ?? "";
        var nameParts = sourceName.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var parsedPersonal = parsed?["personalInfo"];
        static string ValueOr(JsonNode? value, string? fallback) =>
            string.IsNullOrWhiteSpace(value?.ToString()) ? fallback ?? "" : value!.ToString();
        var personalInfo = new JsonObject
        {
            ["firstName"] = ValueOr(parsedPersonal?["firstName"], nameParts.FirstOrDefault()),
            ["lastName"] = ValueOr(parsedPersonal?["lastName"], string.Join(' ', nameParts.Skip(1))),
            ["jobTitle"] = ValueOr(parsedPersonal?["jobTitle"], ""),
            ["email"] = ValueOr(parsedPersonal?["email"], resume.Email),
            ["phone"] = ValueOr(parsedPersonal?["phone"], resume.Phone),
            ["location"] = ValueOr(parsedPersonal?["location"], resume.Location),
            ["linkedinUrl"] = "",
            ["githubUrl"] = "",
            ["websiteUrl"] = "",
        };

        var summaryText = parsed?["summary"]?.ToString();
        var summary = new JsonObject
        {
            ["text"] = string.IsNullOrWhiteSpace(summaryText) ? resume.Summary ?? "" : summaryText,
            ["aiEnhanced"] = false,
        };

        var experienceSections = new JsonArray();
        if (parsed?["experience"] is JsonArray parsedExperience)
        {
            for (var i = 0; i < parsedExperience.Count; i++)
            {
                var role = parsedExperience[i];
                if (role is not JsonObject) continue;
                var bullets = new JsonArray();
                if (role["bullets"] is JsonArray sourceBullets)
                {
                    for (var j = 0; j < sourceBullets.Count; j++)
                    {
                        var bulletText = sourceBullets[j] switch
                        {
                            JsonObject bulletObject => bulletObject["text"]?.ToString() ?? bulletObject["bullet"]?.ToString(),
                            JsonValue bulletValue when bulletValue.TryGetValue<string>(out var text) => text,
                            _ => null,
                        };
                        if (string.IsNullOrWhiteSpace(bulletText)) continue;
                        bullets.Add(new JsonObject
                        {
                            ["id"] = $"b-{i}-{j}",
                            ["text"] = bulletText.Trim(),
                            ["aiEnhanced"] = false,
                            ["originalText"] = null,
                        });
                    }
                }
                experienceSections.Add(new JsonObject
                {
                    ["id"] = $"exp-{i}",
                    ["company"] = role["company"]?.ToString() ?? "",
                    ["title"] = role["title"]?.ToString() ?? "",
                    ["location"] = role["location"]?.ToString() ?? "",
                    ["startDate"] = role["startDate"]?.ToString() ?? "",
                    ["endDate"] = role["endDate"]?.ToString() ?? "",
                    ["isCurrent"] = ParseBoolean(role["isCurrent"]),
                    ["bullets"] = bullets,
                });
            }
        }

        static bool ParseBoolean(JsonNode? value)
        {
            if (value is JsonValue jsonValue && jsonValue.TryGetValue<bool>(out var boolean))
                return boolean;
            return bool.TryParse(value?.ToString(), out var parsedBoolean) && parsedBoolean;
        }

        var educationSections = new JsonArray();
        if (parsed?["education"] is JsonArray parsedEducation)
        {
            for (var i = 0; i < parsedEducation.Count; i++)
            {
                var education = parsedEducation[i];
                if (education is not JsonObject) continue;
                educationSections.Add(new JsonObject
                {
                    ["id"] = $"edu-{i}",
                    ["institution"] = education["institution"]?.ToString() ?? "",
                    ["degree"] = education["degree"]?.ToString() ?? "",
                    ["field"] = education["field"]?.ToString() ?? "",
                    ["startDate"] = education["startDate"]?.ToString() ?? "",
                    ["endDate"] = education["endDate"]?.ToString() ?? "",
                    ["gpa"] = education["gpa"]?.DeepClone(),
                    ["achievements"] = new JsonArray(),
                });
            }
        }
        if (educationSections.Count == 0 && resume.Education is JsonArray savedEducation)
        {
            for (var i = 0; i < savedEducation.Count; i++)
            {
                var education = savedEducation[i];
                if (education is not JsonObject) continue;
                educationSections.Add(new JsonObject
                {
                    ["id"] = $"edu-{i}",
                    ["institution"] = education["institution"]?.ToString() ?? education["school"]?.ToString() ?? "",
                    ["degree"] = education["degree"]?.ToString() ?? "",
                    ["field"] = education["field"]?.ToString() ?? education["major"]?.ToString() ?? "",
                    ["startDate"] = education["startDate"]?.ToString() ?? "",
                    ["endDate"] = education["endDate"]?.ToString() ?? "",
                    ["gpa"] = education["gpa"]?.DeepClone(),
                    ["achievements"] = new JsonArray(),
                });
            }
        }

        var categories = new[] { "Frontend", "Backend", "Databases", "Cloud", "Tools", "Other" };
        var groupedSkills = categories.ToDictionary(category => category, _ => new JsonArray());
        var categorized = parsed?["skills"] as JsonArray;
        if (categorized != null)
        {
            foreach (var group in categorized)
            {
                if (group is not JsonObject skillGroup) continue;
                var rawCategory = skillGroup["category"]?.ToString() ?? "Other";
                var category = categories.FirstOrDefault(candidate =>
                    string.Equals(candidate, rawCategory, StringComparison.OrdinalIgnoreCase)) ?? "Other";
                if (skillGroup["items"] is not JsonArray items) continue;
                foreach (var item in items)
                {
                    var skill = item?.ToString();
                    if (!string.IsNullOrWhiteSpace(skill) && !groupedSkills[category].Any(existing =>
                        string.Equals(existing?.ToString(), skill, StringComparison.OrdinalIgnoreCase)))
                        groupedSkills[category].Add(JsonValue.Create(skill.Trim()));
                }
            }
        }
        if (!groupedSkills.Values.Any(items => items.Count > 0))
            foreach (var skill in JsonUtil.StringList(resume.Skills))
                groupedSkills["Other"].Add(JsonValue.Create(skill));

        if (string.IsNullOrWhiteSpace(personalInfo["jobTitle"]?.ToString()) && experienceSections.Count > 0)
            personalInfo["jobTitle"] = experienceSections[0]?["title"]?.DeepClone() ?? JsonValue.Create("");
        var skillsSection = new JsonArray();
        foreach (var category in categories.Where(category => groupedSkills[category].Count > 0))
        {
            skillsSection.Add(new JsonObject
            {
                ["id"] = $"skills-{category.ToLowerInvariant()}",
                ["category"] = category,
                ["items"] = groupedSkills[category],
                ["isMissing"] = false,
            });
        }

        var doc = new ResumeDocument
        {
            UserId = userId,
            ResumeId = resumeId,
            Title = $"{(sourceName.Length > 0 ? sourceName : "My")}'s Resume",
            PersonalInfo = personalInfo,
            Summary = summary,
            Experience = experienceSections,
            Education = educationSections,
            Skills = skillsSection,
        };
        _db.ResumeDocuments.Add(doc);
        await _db.SaveChangesAsync();
        return doc;
    }
    // ── RB-3: AI enhance ──────────────────────────────────────────────────────

    public async Task<object> EnhanceSummary(string docId, string userId, string tone)
    {
        var doc = await GetDocument(docId, userId);
        var current = doc.Summary["text"]?.ToString() ?? "";

        // Snapshot before AI rewrite
        try { await CreateVersion(docId, doc, "Before AI rewrite"); } catch { }

        var prompt = $@"Rewrite this professional summary in a {tone} tone.
Keep it to 3-4 sentences. Ground the rewrite ONLY in what is stated — do not add skills or experience not present.

Current summary: {current}

Return ONLY the rewritten summary text. No JSON, no markdown, no explanation.";

        // GenerateText — prose output (NOT Generate which forces JSON)
        var text = await _ai.GenerateText(AiModels.Parser, prompt);
        return new { text = text.Trim() };
    }

    public async Task<object> EnhanceBullet(string docId, string userId, string bulletText, string jobTitle)
    {
        await AssertOwnership(docId, userId);

        var prompt = $@"Rewrite this resume bullet point for a {jobTitle} role.
Use strong action verbs. Quantify impact if possible.
Original: {bulletText}
Return ONLY the rewritten bullet. No explanation, no quotes, no markdown.";

        var text = await _ai.GenerateText(AiModels.Parser, prompt);
        return new { text = text.Trim() };
    }

    public async Task<object> SuggestSkills(string docId, string userId)
    {
        var doc = await GetDocument(docId, userId);
        var jd = doc.TargetJobDescription;
        if (string.IsNullOrEmpty(jd)) return new { suggested = new List<string>(), missing = new List<string>() };

        var existingSkills = new List<string>();
        if (doc.Skills is JsonArray groups)
        {
            foreach (var g in groups) existingSkills.AddRange(JsonUtil.StringList(g?["items"]));
        }

        var prompt = $@"Given these skills: {string.Join(", ", existingSkills)}
And this job description: {jd.Substring(0, Math.Min(jd.Length, 1500))}

Return ONLY valid JSON:
{{ ""suggested"": [""skill to add""], ""missing"": [""skill not in resume but required""] }}

suggested = skills from JD the user should highlight/add.
missing = skills in JD not present in user's list at all.";

        // Generate — structured JSON output
        var raw = await _ai.Generate(AiModels.Reasoner, prompt);
        return new
        {
            suggested = JsonUtil.StringList(raw?["suggested"]),
            missing = JsonUtil.StringList(raw?["missing"]),
        };
    }

    public async Task<object> ImproveSection(string docId, string userId, string section, string content)
    {
        await AssertOwnership(docId, userId);

        var prompt = $@"Improve this resume section ({section}): {content.Substring(0, Math.Min(content.Length, 2000))}
Return only the improved version as plain text.";

        var improved = await _ai.GenerateText(AiModels.Parser, prompt);
        return new { improved = improved.Trim() };
    }

    // ── RB-4: Live ATS score ──────────────────────────────────────────────────

    public async Task<object> GetDocumentAtsScore(string docId, string userId)
    {
        var doc = await GetDocument(docId, userId);
        var text = DocumentToText(doc);

        var data = _atsService.AnalyzeText(text, "generic");
        var score = JsonUtil.Num(data, "score");
        JsonNode issues = data["formatting_issues"]?.DeepClone() ?? new JsonArray();

        doc.AtsScore = score;
        doc.LastAtsScan = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        return new { score, issues };
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    public string DocumentToText(ResumeDocument doc)
    {
        var pi = doc.PersonalInfo;
        var lines = new List<string>
        {
            $"{pi["firstName"]} {pi["lastName"]}".Trim(),
        };
        void PushIf(string? v) { if (!string.IsNullOrWhiteSpace(v)) lines.Add(v!); }
        PushIf(pi["email"]?.ToString());
        PushIf(pi["phone"]?.ToString());
        PushIf(pi["location"]?.ToString());
        PushIf(pi["linkedinUrl"]?.ToString());

        var summary = doc.Summary["text"]?.ToString();
        if (!string.IsNullOrWhiteSpace(summary)) { lines.Add(""); lines.Add("SUMMARY"); lines.Add(summary!); }

        if (doc.Experience is JsonArray exp && exp.Count > 0)
        {
            lines.Add(""); lines.Add("EXPERIENCE");
            foreach (var e in exp)
            {
                lines.Add($"{e?["title"]} at {e?["company"]}");
                if (e?["bullets"] is JsonArray bullets)
                    foreach (var b in bullets) lines.Add($"• {b?["text"]}");
            }
        }

        if (doc.Education is JsonArray edu && edu.Count > 0)
        {
            lines.Add(""); lines.Add("EDUCATION");
            foreach (var e in edu) lines.Add($"{e?["degree"]} {e?["field"]} - {e?["institution"]}");
        }

        if (doc.Skills is JsonArray skillGroups && skillGroups.Count > 0)
        {
            lines.Add(""); lines.Add("SKILLS");
            foreach (var g in skillGroups)
                lines.Add($"{g?["category"]}: {string.Join(", ", JsonUtil.StringList(g?["items"]))}");
        }

        if (doc.Certifications is JsonArray certs && certs.Count > 0)
        {
            lines.Add(""); lines.Add("CERTIFICATIONS");
            foreach (var c in certs) lines.Add($"{c?["name"]} - {c?["issuer"]} ({c?["date"]})");
        }

        if (doc.Projects is JsonArray projects && projects.Count > 0)
        {
            lines.Add(""); lines.Add("PROJECTS");
            foreach (var p in projects)
            {
                lines.Add(p?["name"]?.ToString() ?? "");
                var desc = p?["description"]?.ToString();
                if (!string.IsNullOrWhiteSpace(desc)) lines.Add(desc!);
            }
        }

        return string.Join("\n", lines);
    }

    private async Task<ResumeDocument> AssertOwnership(string id, string userId)
    {
        var doc = await _db.ResumeDocuments.AsNoTracking().FirstOrDefaultAsync(d => d.Id == id);
        if (doc == null) throw new NotFoundException("Resume document not found");
        if (doc.UserId != userId) throw new ForbiddenException();
        return doc;
    }

    private async Task CreateVersion(string docId, ResumeDocument doc, string? label = null)
    {
        var count = await _db.ResumeDocumentVersions.CountAsync(v => v.DocumentId == docId);
        var snapshot = new JsonObject
        {
            ["title"] = doc.Title,
            ["template"] = doc.Template,
            ["personalInfo"] = doc.PersonalInfo.DeepClone(),
            ["summary"] = doc.Summary.DeepClone(),
            ["experience"] = doc.Experience.DeepClone(),
            ["education"] = doc.Education.DeepClone(),
            ["skills"] = doc.Skills.DeepClone(),
            ["certifications"] = doc.Certifications.DeepClone(),
            ["projects"] = doc.Projects.DeepClone(),
            ["languages"] = doc.Languages.DeepClone(),
            ["customSections"] = doc.CustomSections.DeepClone(),
        };
        _db.ResumeDocumentVersions.Add(new ResumeDocumentVersion
        {
            DocumentId = docId,
            VersionNumber = count + 1,
            Snapshot = snapshot,
            Label = label,
        });
        await _db.SaveChangesAsync();
    }
}
