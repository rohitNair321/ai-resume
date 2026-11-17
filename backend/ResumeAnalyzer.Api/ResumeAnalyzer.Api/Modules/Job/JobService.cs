using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Config;
using ResumeAnalyzer.Api.Core;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Modules.Job;

public class JobListingDto
{
    public string Id { get; set; } = "";
    public string Title { get; set; } = "Untitled Role";
    public string Company { get; set; } = "Company";
    public string Location { get; set; } = "";
    public string Type { get; set; } = "Full-time";
    public string? Salary { get; set; }
    public List<string> Tags { get; set; } = new();
    public string Url { get; set; } = "#";
    public string? PostedAt { get; set; }
    public int? MatchScore { get; set; }
    public string? ScoreReason { get; set; }
    public string? Source { get; set; }
    public string Description { get; set; } = "";
}

public class JobMatchResult
{
    public double MatchScore { get; set; }
    public JsonNode MatchedSkills { get; set; } = new JsonArray();
    public JsonNode MissingSkills { get; set; } = new JsonArray();
    public JsonNode NiceToHaveSkills { get; set; } = new JsonArray();
    public string Summary { get; set; } = "";

    // Phase 13.3 — per-gap criticality + JD evidence quotes; "method" = grounded | llm.
    public JsonNode Gaps { get; set; } = new JsonArray();
    public string Method { get; set; } = "llm";

    public object ToData() => new
    {
        matchScore = MatchScore,
        matchedSkills = MatchedSkills,
        missingSkills = MissingSkills,
        niceToHaveSkills = NiceToHaveSkills,
        summary = Summary,
        gaps = Gaps,
        method = Method,
    };

    public object ToResponse() => new { statusCode = 200, message = "Job match completed", data = ToData() };
}

/// <summary>Port of backend/src/modules/job/job/job.service.ts.</summary>
public class JobService
{
    private static readonly TimeSpan RemoteOkCacheTtl = TimeSpan.FromHours(1);
    private static readonly object CacheLock = new();
    private static List<JsonNode>? _remoteOkCache;
    private static DateTime _remoteOkFetchedAt = DateTime.MinValue;

    private readonly AiService _ai;
    private readonly SkillMatchService _skillMatch;
    private readonly AppDbContext _db;
    private readonly IHttpClientFactory _httpFactory;
    private readonly ILogger<JobService> _logger;
    private readonly string _jsearchKey;
    private readonly string _adzunaId;
    private readonly string _adzunaKey;
    private readonly string _remoteOkUserAgent;

    public JobService(AiService ai, SkillMatchService skillMatch, AppDbContext db, IHttpClientFactory httpFactory,
        IConfiguration config, ILogger<JobService> logger)
    {
        _ai = ai;
        _skillMatch = skillMatch;
        _db = db;
        _httpFactory = httpFactory;
        _logger = logger;
        _jsearchKey = config["JobApis:JSearchApiKey"] ?? "";
        _adzunaId = config["JobApis:AdzunaAppId"] ?? "";
        _adzunaKey = config["JobApis:AdzunaAppKey"] ?? "";
        _remoteOkUserAgent = config["App:RemoteOkUserAgent"] ?? "PrepAI/1.0 job-aggregator";
    }

    private HttpClient Client() => _httpFactory.CreateClient();

    // ── Job match ─────────────────────────────────────────────────────────────

    public async Task<JobMatchResult> MatchJob(List<string> skills, string jobDescription, string? resumeId = null)
    {
        // Phase 13.3: try the deterministic embedding pre-pass first; it returns null
        // (and we fall through to the pure-LLM prompt below) if extraction/embeddings fail.
        var grounded = await _skillMatch.Analyze(skills, jobDescription);
        if (grounded != null)
        {
            _logger.LogInformation("[JobMatch] grounded score={Score} matched={M} gaps={G}",
                grounded.MatchScore, (grounded.MatchedSkills as JsonArray)?.Count, (grounded.Gaps as JsonArray)?.Count);
            return grounded;
        }

        var prompt = $@"You are a senior technical recruiter scoring a candidate's fit for a job opening.

## Context
Candidate skills: {string.Join(", ", skills)}

Job description:
{jobDescription.Substring(0, Math.Min(jobDescription.Length, 3000))}

## Task
Analyse how closely the candidate's skills match the job requirements. Be precise — not generous.

## Scoring rubric
- 85–100: Candidate has 90%+ of required skills including all critical ones
- 70–84:  Has most required skills; missing only 1–2 secondary skills
- 50–69:  Has core skills but missing some required and/or many preferred ones
- 30–49:  Relevant background but significant skill gaps exist
- 0–29:   Poor fit — multiple critical required skills are absent

## Format
Return ONLY this JSON (no markdown fences, no explanation):
{{
  ""matchScore"": <integer 0-100>,
  ""matchedSkills"": [""skills the candidate has that directly appear in the JD""],
  ""missingSkills"": [""required skills from the JD the candidate lacks""],
  ""niceToHaveSkills"": [""preferred/bonus skills from the JD the candidate lacks""],
  ""summary"": ""2–3 sentences: overall fit level, biggest strength, most important gap to close""
}}";

        var result = await _ai.Generate(AiModels.Reasoner, prompt);

        return new JobMatchResult
        {
            MatchScore = JsonUtil.Num(result, "matchScore"),
            MatchedSkills = result?["matchedSkills"]?.DeepClone() ?? new JsonArray(),
            MissingSkills = result?["missingSkills"]?.DeepClone() ?? new JsonArray(),
            NiceToHaveSkills = result?["niceToHaveSkills"]?.DeepClone() ?? new JsonArray(),
            Summary = result?["summary"]?.ToString() ?? "",
        };
    }

    // ── 5a: Smart search query generator ──────────────────────────────────────

    private async Task<string> GenerateSearchQuery(List<string> skills, string seniority, string? location)
    {
        var prompt = $@"Given these candidate skills: {string.Join(", ", skills.Take(8))}
Seniority level: {seniority}
{(location != null ? $"Preferred location: {location}" : "")}

Return a single optimised job board search string (like ""senior angular nestjs developer remote"").
Plain text only. No JSON. No explanation. One line.";

        try
        {
            var text = await _ai.GenerateText(AiModels.Parser, prompt);
            var cleaned = text.Replace("'", "").Replace("\"", "").Trim();
            return cleaned.Length > 0 ? cleaned : string.Join(" ", skills.Take(3));
        }
        catch
        {
            return string.Join(" ", skills.Take(3));
        }
    }

    // ── 5a: AI result scorer (deepseek-r1, max 5 concurrent) ─────────────────

    private async Task<(int Score, string Reason)> ScoreJobResult(JobListingDto job, List<string> skills, string resumeSummary)
    {
        var titleDesc = $"{job.Title} {job.Description.Substring(0, Math.Min(job.Description.Length, 300))}";
        var prompt = $@"Rate this job listing's relevance to the candidate on a scale of 0-100.

Job: {titleDesc}
Company: {job.Company}
Candidate skills: {string.Join(", ", skills.Take(8))}
Candidate background: {resumeSummary.Substring(0, Math.Min(resumeSummary.Length, 200))}

Return ONLY this JSON (no explanation, no markdown):
{{""score"": number, ""reason"": ""one sentence reason""}}";

        try
        {
            var parsed = await _ai.Generate(AiModels.Reasoner, prompt);
            var score = (int)Math.Min(100, Math.Max(0, JsonUtil.Num(parsed, "score")));
            return (score, parsed?["reason"]?.ToString() ?? "");
        }
        catch
        {
            // Fallback to keyword scoring
            return (ScoreJob(titleDesc, skills, 50), "");
        }
    }

    // ── Job search — orchestrator (Phase 5a + 5b) ─────────────────────────────

    public async Task<object> SearchJobs(
        string jobDescription, List<string> skills, string resumeSummary,
        string seniority, double matchScore, string? location)
    {
        // 1. Generate an AI-optimised search query
        var smartQuery = await GenerateSearchQuery(skills, seniority, location);
        _logger.LogInformation("[Jobs] AI query: \"{Query}\"", smartQuery);

        // 2. Fetch all sources in parallel
        var tasks = new (string Label, Task<List<JobListingDto>> Task)[]
        {
            ("JSearch", _jsearchKey.Length > 0 ? SearchJSearch(smartQuery, skills, matchScore) : Task.FromResult(new List<JobListingDto>())),
            ("Adzuna", _adzunaId.Length > 0 && _adzunaKey.Length > 0 ? SearchAdzuna(smartQuery, skills, matchScore) : Task.FromResult(new List<JobListingDto>())),
            ("Remotive", SearchRemotive(smartQuery, skills, matchScore)),
            ("RemoteOK", FetchRemoteOk(smartQuery, skills)),
            ("HN", FetchHnJobs(smartQuery)),
        };

        var allRaw = new List<JobListingDto>();
        foreach (var (label, task) in tasks)
        {
            try { allRaw.AddRange(await task); }
            catch (Exception ex) { _logger.LogWarning("[Jobs] {Label} failed: {Msg}", label, ex.Message); }
        }

        // 3. Deduplicate by URL
        var seen = new HashSet<string>();
        var unique = allRaw.Where(j => j.Url != "#" && !string.IsNullOrEmpty(j.Url) && seen.Add(j.Url)).ToList();
        _logger.LogInformation("[Jobs] {Count} unique jobs from all sources", unique.Count);

        // 4. AI score each result (5 concurrent max)
        var scored = new List<JobListingDto>();
        for (var i = 0; i < unique.Count; i += 5)
        {
            var batch = unique.Skip(i).Take(5).ToList();
            var scores = await Task.WhenAll(batch.Select(j => ScoreJobResult(j, skills, resumeSummary)));
            for (var idx = 0; idx < batch.Count; idx++)
            {
                batch[idx].MatchScore = scores[idx].Score;
                batch[idx].ScoreReason = scores[idx].Reason;
                scored.Add(batch[idx]);
            }
        }

        // 5. Filter low-score results and sort
        var filtered = scored
            .Where(j => (j.MatchScore ?? 0) >= 40)
            .OrderByDescending(j => j.MatchScore ?? 0)
            .Take(25)
            .ToList();

        _logger.LogInformation("[Jobs] {Count} jobs after AI scoring (score >= 40)", filtered.Count);

        return new { statusCode = 200, data = filtered };
    }

    // ── JSearch (RapidAPI) ────────────────────────────────────────────────────

    private async Task<List<JobListingDto>> SearchJSearch(string query, List<string> skills, double matchScore)
    {
        try
        {
            var qs = new Dictionary<string, string>
            {
                ["query"] = query,
                ["page"] = "1",
                ["num_pages"] = "2",
                ["date_posted"] = "month",
                ["country"] = "in",
                ["language"] = "en",
                ["location"] = "India",
            };
            var url = "https://jsearch.p.rapidapi.com/search?" +
                string.Join("&", qs.Select(kv => $"{kv.Key}={Uri.EscapeDataString(kv.Value)}"));
            _logger.LogInformation("[Jobs] JSearch \"{Query}\"", query);

            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            req.Headers.Add("X-RapidAPI-Key", _jsearchKey);
            req.Headers.Add("X-RapidAPI-Host", "jsearch.p.rapidapi.com");
            using var res = await Client().SendAsync(req);
            if (!res.IsSuccessStatusCode) throw new Exception($"JSearch {(int)res.StatusCode}");

            var data = JsonNode.Parse(await res.Content.ReadAsStringAsync());
            var raw = data?["data"] as JsonArray ?? new JsonArray();

            var list = new List<JobListingDto>();
            var i = 0;
            foreach (var j in raw)
            {
                var title = j?["job_title"]?.ToString() ?? "Untitled Role";
                var description = j?["job_description"]?.ToString() ?? "";
                var applyLink = j?["job_apply_link"]?.ToString() ?? j?["job_google_link"]?.ToString() ?? "#";
                var loc = FormatLocation(j?["job_city"]?.ToString(), j?["job_state"]?.ToString(), j?["job_country"]?.ToString());

                var lower = loc.ToLowerInvariant();
                var isForeign = lower.Contains("usa") || lower.Contains("united states") || lower.Contains("uk") || lower.Contains("europe");
                if (isForeign) { i++; continue; }

                list.Add(new JobListingDto
                {
                    Id = j?["job_id"]?.ToString() ?? i.ToString(),
                    Title = title,
                    Company = j?["employer_name"]?.ToString() ?? "Company",
                    Location = loc,
                    Type = j?["job_employment_type"]?.ToString() ?? "Full-time",
                    Salary = FormatSalary(NumOrNull(j?["job_min_salary"]), NumOrNull(j?["job_max_salary"]), j?["job_salary_currency"]?.ToString()),
                    Tags = ExtractTags($"{title} {description}", skills),
                    Url = applyLink,
                    PostedAt = RelativeTimeOrNull(j?["job_posted_at_datetime_utc"]?.ToString()),
                    MatchScore = ScoreJob($"{title} {description}", skills, matchScore),
                    Source = DetectSource(applyLink),
                    Description = description,
                });
                i++;
            }
            return list;
        }
        catch (Exception ex)
        {
            _logger.LogWarning("[Jobs] JSearch failed: {Msg}", ex.Message);
            return new List<JobListingDto>();
        }
    }

    // ── Adzuna India ──────────────────────────────────────────────────────────

    private async Task<List<JobListingDto>> SearchAdzuna(string query, List<string> skills, double matchScore)
    {
        try
        {
            var url = "https://api.adzuna.com/v1/api/jobs/in/search/1" +
                $"?app_id={Uri.EscapeDataString(_adzunaId)}&app_key={Uri.EscapeDataString(_adzunaKey)}" +
                $"&results_per_page=12&what={Uri.EscapeDataString(query)}&where=India&sort_by=date&content_type=application/json";
            using var res = await Client().GetAsync(url);
            if (!res.IsSuccessStatusCode) throw new Exception($"Adzuna {(int)res.StatusCode}");

            var data = JsonNode.Parse(await res.Content.ReadAsStringAsync());
            var raw = data?["results"] as JsonArray ?? new JsonArray();

            var list = new List<JobListingDto>();
            var i = 0;
            foreach (var j in raw.Take(12))
            {
                var title = j?["title"]?.ToString() ?? "Untitled Role";
                var description = j?["description"]?.ToString() ?? "";
                list.Add(new JobListingDto
                {
                    Id = j?["id"]?.ToString() ?? i.ToString(),
                    Title = title,
                    Company = j?["company"]?["display_name"]?.ToString() ?? "Company",
                    Location = j?["location"]?["display_name"]?.ToString() ?? "India",
                    Type = j?["contract_time"]?.ToString() == "part_time" ? "Part-time" : "Full-time",
                    Salary = FormatSalary(NumOrNull(j?["salary_min"]), NumOrNull(j?["salary_max"]), "₹"),
                    Tags = ExtractTags($"{title} {description}", skills),
                    Url = j?["redirect_url"]?.ToString() ?? "#",
                    PostedAt = RelativeTimeOrNull(j?["created"]?.ToString()),
                    MatchScore = ScoreJob($"{title} {description}", skills, matchScore),
                    Source = "adzuna",
                    Description = description,
                });
                i++;
            }
            return list;
        }
        catch (Exception ex)
        {
            _logger.LogWarning("[Jobs] Adzuna failed: {Msg}", ex.Message);
            return new List<JobListingDto>();
        }
    }

    // ── Remotive (free fallback) ──────────────────────────────────────────────

    private async Task<List<JobListingDto>> SearchRemotive(string query, List<string> skills, double matchScore)
    {
        try
        {
            using var res = await Client().GetAsync(
                $"https://remotive.com/api/remote-jobs?search={Uri.EscapeDataString(query)}&limit=10");
            if (!res.IsSuccessStatusCode) throw new Exception($"Remotive {(int)res.StatusCode}");

            var data = JsonNode.Parse(await res.Content.ReadAsStringAsync());
            var raw = data?["jobs"] as JsonArray ?? new JsonArray();

            var list = new List<JobListingDto>();
            var i = 0;
            foreach (var j in raw.Take(10))
            {
                var title = j?["title"]?.ToString() ?? "Untitled Role";
                var description = j?["description"]?.ToString() ?? "";
                var tags = j?["tags"] is JsonArray t ? string.Join(" ", JsonUtil.StringList(t)) : "";
                var salary = j?["salary"]?.ToString();
                list.Add(new JobListingDto
                {
                    Id = j?["id"]?.ToString() ?? i.ToString(),
                    Title = title,
                    Company = j?["company_name"]?.ToString() ?? "Company",
                    Location = j?["candidate_required_location"]?.ToString() ?? "Remote",
                    Type = j?["job_type"]?.ToString() ?? "Full-time",
                    Salary = string.IsNullOrEmpty(salary) ? null : salary,
                    Tags = ExtractTags($"{title} {tags}", skills),
                    Url = j?["url"]?.ToString() ?? "#",
                    PostedAt = RelativeTimeOrNull(j?["publication_date"]?.ToString()),
                    MatchScore = ScoreJob($"{title} {description}", skills, matchScore),
                    Source = "remotive",
                    Description = description,
                });
                i++;
            }
            return list;
        }
        catch (Exception ex)
        {
            _logger.LogWarning("[Jobs] Remotive failed: {Msg}", ex.Message);
            return new List<JobListingDto>();
        }
    }

    // ── 5b: RemoteOK (free, no key, cached 1h) ────────────────────────────────

    private async Task<List<JobListingDto>> FetchRemoteOk(string query, List<string> skills)
    {
        try
        {
            List<JsonNode>? raw;
            lock (CacheLock)
            {
                raw = (_remoteOkCache != null && DateTime.UtcNow - _remoteOkFetchedAt < RemoteOkCacheTtl)
                    ? _remoteOkCache
                    : null;
            }

            if (raw != null)
            {
                _logger.LogInformation("[Jobs] RemoteOK from cache");
            }
            else
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, "https://remoteok.com/api");
                req.Headers.TryAddWithoutValidation("User-Agent", _remoteOkUserAgent);
                using var res = await Client().SendAsync(req);
                if (!res.IsSuccessStatusCode) throw new Exception($"RemoteOK {(int)res.StatusCode}");
                var data = JsonNode.Parse(await res.Content.ReadAsStringAsync());
                // First element is a metadata object — skip it
                raw = data is JsonArray arr
                    ? arr.Skip(1).Where(x => x != null).Select(x => x!.DeepClone()).ToList()
                    : new List<JsonNode>();
                lock (CacheLock)
                {
                    _remoteOkCache = raw;
                    _remoteOkFetchedAt = DateTime.UtcNow;
                }
                _logger.LogInformation("[Jobs] RemoteOK fetched {Count} items", raw.Count);
            }

            var lowerSkills = skills.Select(s => s.ToLowerInvariant()).ToList();

            var list = new List<JobListingDto>();
            var i = 0;
            foreach (var j in raw)
            {
                var tags = JsonUtil.StringList(j["tags"]).Select(t => t.ToLowerInvariant()).ToList();
                if (!lowerSkills.Any(s => tags.Contains(s))) { i++; continue; }
                if (list.Count >= 12) break;

                var position = j["position"]?.ToString() ?? "Untitled Role";
                var description = j["description"]?.ToString() ?? "";
                var salaryMin = NumOrNull(j["salary_min"]);
                var salaryMax = NumOrNull(j["salary_max"]);

                list.Add(new JobListingDto
                {
                    Id = j["id"]?.ToString() ?? i.ToString(),
                    Title = position,
                    Company = j["company"]?.ToString() ?? "Company",
                    Location = "Remote",
                    Type = "Full-time",
                    Salary = salaryMin.HasValue && salaryMax.HasValue
                        ? $"${salaryMin.Value / 1000}k – ${salaryMax.Value / 1000}k"
                        : null,
                    Tags = ExtractTags($"{position} {description}", skills),
                    Url = j["url"]?.ToString() ?? "#",
                    PostedAt = RelativeTimeOrNull(j["date"]?.ToString()),
                    Source = "remoteok",
                    Description = description,
                });
                i++;
            }
            return list;
        }
        catch (Exception ex)
        {
            _logger.LogWarning("[Jobs] RemoteOK failed: {Msg}", ex.Message);
            return new List<JobListingDto>();
        }
    }

    // ── 5b: HN Who's Hiring (Algolia, free, no key) ───────────────────────────

    private async Task<List<JobListingDto>> FetchHnJobs(string query)
    {
        try
        {
            var thirtyDaysAgo = DateTimeOffset.UtcNow.AddDays(-30).ToUnixTimeSeconds();
            var url = "https://hn.algolia.com/api/v1/search" +
                $"?query={Uri.EscapeDataString(query)}&tags={Uri.EscapeDataString("ask_hn,story")}" +
                $"&numericFilters={Uri.EscapeDataString($"created_at_i>{thirtyDaysAgo}")}&hitsPerPage=20";
            using var res = await Client().GetAsync(url);
            if (!res.IsSuccessStatusCode) throw new Exception($"HN Algolia {(int)res.StatusCode}");

            var data = JsonNode.Parse(await res.Content.ReadAsStringAsync());
            var hits = data?["hits"] as JsonArray ?? new JsonArray();

            var list = new List<JobListingDto>();
            var i = 0;
            foreach (var h in hits)
            {
                var title = h?["title"]?.ToString()?.ToLowerInvariant() ?? "";
                if (!title.Contains("hiring")) { i++; continue; }
                if (list.Count >= 10) break;

                var titleParts = (h?["title"]?.ToString() ?? "").Split('|').Select(p => p.Trim()).ToArray();
                var company = titleParts.Length > 0 ? titleParts[0] : "Company";
                var role = titleParts.Length > 1 ? titleParts[1] : query;
                var loc = titleParts.Length > 2 ? titleParts[2] : "Remote";
                var objectId = h?["objectID"]?.ToString() ?? i.ToString();

                list.Add(new JobListingDto
                {
                    Id = objectId,
                    Title = role,
                    Company = company,
                    Location = loc,
                    Type = "Full-time",
                    Tags = new List<string>(),
                    Url = h?["url"]?.ToString() ?? $"https://news.ycombinator.com/item?id={objectId}",
                    PostedAt = RelativeTimeOrNull(h?["created_at"]?.ToString()),
                    Source = "hn",
                    Description = h?["_highlightResult"]?["story_text"]?["value"]?.ToString() ?? "",
                });
                i++;
            }
            return list;
        }
        catch (Exception ex)
        {
            _logger.LogWarning("[Jobs] HN Algolia failed: {Msg}", ex.Message);
            return new List<JobListingDto>();
        }
    }

    // ── 5c: Job Tracker CRUD ──────────────────────────────────────────────────

    public async Task<JobTracker> CreateTrackerEntry(string userId, CreateTrackerDto dto)
    {
        var entry = new JobTracker
        {
            UserId = userId,
            Title = dto.Title,
            Company = dto.Company,
            Location = dto.Location,
            Url = dto.Url,
            Description = dto.Description,
            Salary = dto.Salary,
            Source = dto.Source,
            Priority = dto.Priority ?? "Medium",
            Notes = dto.Notes,
            Deadline = dto.Deadline,
            MatchScore = dto.MatchScore,
            ScoreReason = dto.ScoreReason,
            ResumeId = dto.ResumeId,
        };
        _db.JobTrackers.Add(entry);
        await _db.SaveChangesAsync();
        return entry;
    }

    public async Task<List<JobTracker>> GetUserTrackerEntries(string userId, string? status, string? priority)
    {
        var query = _db.JobTrackers.AsNoTracking().Where(t => t.UserId == userId);
        if (!string.IsNullOrEmpty(status)) query = query.Where(t => t.Status == status);
        if (!string.IsNullOrEmpty(priority)) query = query.Where(t => t.Priority == priority);
        return await query.OrderByDescending(t => t.CreatedAt).ToListAsync();
    }

    public async Task<JobTracker> UpdateTrackerEntry(string userId, string id, UpdateTrackerDto dto)
    {
        var entry = await _db.JobTrackers.FirstOrDefaultAsync(t => t.Id == id && t.UserId == userId);
        if (entry == null) throw new ForbiddenException("Not found or access denied");

        if (dto.Title != null) entry.Title = dto.Title;
        if (dto.Company != null) entry.Company = dto.Company;
        if (dto.Location != null) entry.Location = dto.Location;
        if (dto.Url != null) entry.Url = dto.Url;
        if (dto.Description != null) entry.Description = dto.Description;
        if (dto.Salary != null) entry.Salary = dto.Salary;
        if (dto.Source != null) entry.Source = dto.Source;
        if (dto.Priority != null) entry.Priority = dto.Priority;
        if (dto.Notes != null) entry.Notes = dto.Notes;
        if (dto.Deadline != null) entry.Deadline = dto.Deadline;
        if (dto.MatchScore != null) entry.MatchScore = dto.MatchScore;
        if (dto.ScoreReason != null) entry.ScoreReason = dto.ScoreReason;
        if (dto.Status != null) entry.Status = dto.Status;
        if (dto.ResumeId != null) entry.ResumeId = dto.ResumeId;
        await _db.SaveChangesAsync();
        return entry;
    }

    // ── 15.1: Outcome analytics — "what got callbacks" ─────────────────────────

    // Application funnel order; anything past "Applied" counts as a positive response.
    private static readonly Dictionary<string, int> StatusStage = new()
    {
        ["Saved"] = 0, ["Applied"] = 1, ["Recruiter Call"] = 2, ["Phone Screen"] = 3,
        ["Onsite"] = 4, ["Offer"] = 5, ["Rejected"] = 1, ["Withdrew"] = 1,
    };

    private sealed record AppRow(string Status, int? MatchScore, string? ResumeId);
    private sealed record BandRow(string Band, int Applied, int Callbacks, double CallbackRate);

    private static int Callbacks(IEnumerable<AppRow> xs) => xs.Count(j => Stage(j.Status) >= 2);
    private static int Offers(IEnumerable<AppRow> xs) => xs.Count(j => j.Status == "Offer");

    /// <summary>
    /// Correlates tracked-job outcomes with the match score and resume used, so the user can
    /// see what actually gets callbacks. A "callback" = the application reached Recruiter Call
    /// or beyond (current status). Note: status is the current stage, so a job rejected AFTER an
    /// interview is undercounted — a known limitation until we track the peak stage reached.
    /// </summary>
    public async Task<object> GetOutcomes(string userId)
    {
        var trackedCount = await _db.JobTrackers.AsNoTracking().CountAsync(t => t.UserId == userId);
        var rows = await _db.JobTrackers.AsNoTracking()
            .Where(t => t.UserId == userId)
            .Select(t => new AppRow(t.Status, t.MatchScore, t.ResumeId))
            .ToListAsync();

        // Applied = they actually submitted (any stage past Saved).
        var applied = rows.Where(j => Stage(j.Status) >= 1).ToList();
        var totalApplied = applied.Count;
        var callbacks = Callbacks(applied);
        var offers = Offers(applied);

        // By match-score band → does a higher match correlate with more callbacks?
        var byMatchBand = ComputeBands(applied);

        // By resume → which resume gets the best response.
        var resumeIds = applied.Where(j => j.ResumeId != null).Select(j => j.ResumeId!).Distinct().ToList();
        var resumeNames = await _db.Resumes.AsNoTracking()
            .Where(r => resumeIds.Contains(r.Id))
            .ToDictionaryAsync(r => r.Id, r => r.Name ?? r.FileName);
        var byResume = applied.Where(j => j.ResumeId != null)
            .GroupBy(j => j.ResumeId!)
            .Select(g => new
            {
                resumeId = g.Key,
                resumeName = resumeNames.GetValueOrDefault(g.Key, "Resume"),
                applied = g.Count(),
                callbacks = Callbacks(g),
                offers = Offers(g),
                callbackRate = Math.Round((double)Callbacks(g) / g.Count(), 2),
            })
            .OrderByDescending(x => x.callbackRate).ThenByDescending(x => x.applied)
            .ToList();

        return new
        {
            funnel = new
            {
                tracked = trackedCount,
                applied = totalApplied,
                callbacks,
                offers,
                rejected = applied.Count(j => j.Status == "Rejected"),
            },
            callbackRate = totalApplied > 0 ? Math.Round((double)callbacks / totalApplied, 2) : 0,
            offerRate = totalApplied > 0 ? Math.Round((double)offers / totalApplied, 2) : 0,
            byMatchBand = byMatchBand.Select(b => new { band = b.Band, applied = b.Applied, callbacks = b.Callbacks, callbackRate = b.CallbackRate }),
            byResume,
            insight = BuildOutcomeInsight(byMatchBand),
        };
    }

    private static readonly (string label, int lo, int hi)[] MatchBands =
        { ("85-100", 85, 100), ("70-84", 70, 84), ("50-69", 50, 69), ("0-49", 0, 49) };

    private static List<BandRow> ComputeBands(List<AppRow> applied) =>
        MatchBands.Select(b =>
        {
            var inBand = applied.Where(j => j.MatchScore is int m && m >= b.lo && m <= b.hi).ToList();
            return new BandRow(b.label, inBand.Count, Callbacks(inBand),
                inBand.Count > 0 ? Math.Round((double)Callbacks(inBand) / inBand.Count, 2) : 0);
        }).Where(x => x.Applied > 0).ToList();

    private static string BandLabelFor(int score)
        => MatchBands.First(b => score >= b.lo && score <= b.hi).label;

    private static int Stage(string? status) => StatusStage.GetValueOrDefault(status ?? "Saved", 0);

    // ── 15.2: Feed outcome insights back into recommendations ──────────────────

    /// <summary>
    /// Turns the user's own outcome history into actionable recommendations, optionally
    /// tailored to a specific match score (e.g. a job they're about to apply to). Degrades to
    /// a "track more" prompt until there's enough signal (≥3 applications).
    /// </summary>
    public async Task<object> GetRecommendations(string userId, int? matchScore)
    {
        var rows = await _db.JobTrackers.AsNoTracking()
            .Where(t => t.UserId == userId)
            .Select(t => new AppRow(t.Status, t.MatchScore, t.ResumeId))
            .ToListAsync();
        var applied = rows.Where(j => Stage(j.Status) >= 1).ToList();
        var bands = ComputeBands(applied);
        var recs = new List<object>();

        // Contextual advice for a specific score — useful even with limited history.
        if (matchScore is int ms)
        {
            var label = BandLabelFor(ms);
            var band = bands.FirstOrDefault(b => b.Band == label);
            var best = bands.Where(b => b.Applied >= 2).OrderByDescending(b => b.CallbackRate).FirstOrDefault();
            if (band is { Applied: >= 2 })
            {
                var rate = (int)Math.Round(band.CallbackRate * 100);
                recs.Add(Rec(rate >= 30 ? "positive" : "warning", rate >= 30 ? "thumb_up" : "build",
                    $"This role is in your {label}% band",
                    rate > 0
                        ? $"Your applications at this match level get callbacks {rate}% of the time."
                        : "Applications at this match level haven't produced callbacks for you yet — consider tailoring first."));
            }
            if (best != null && band != null && best.CallbackRate > band.CallbackRate && best.Band != band.Band)
                recs.Add(Rec("info", "trending_up", $"Aim for your {best.Band}% band",
                    $"Tailoring this resume to reach {best.Band}% could lift your callback odds — that band converts best for you."));
        }

        if (applied.Count < 3)
        {
            if (recs.Count == 0)
                recs.Add(Rec("info", "insights", "Track more applications",
                    "Apply to and update the status of at least 3 tracked jobs to unlock personalised outcome insights."));
            return new { hasData = false, recommendations = recs };
        }

        var withData = bands.Where(b => b.Applied >= 2).ToList();
        var topBand = withData.OrderByDescending(b => b.CallbackRate).FirstOrDefault();
        var lowBand = withData.OrderBy(b => b.CallbackRate).FirstOrDefault();

        if (topBand is { CallbackRate: > 0 })
            recs.Add(Rec("positive", "military_tech", $"Your sweet spot is a {topBand.Band}% match",
                $"Applications in this band get callbacks {(int)Math.Round(topBand.CallbackRate * 100)}% of the time — prioritise roles you match this closely."));

        if (topBand != null && lowBand != null && lowBand.CallbackRate == 0 && topBand.CallbackRate > 0 && topBand.Band != lowBand.Band)
            recs.Add(Rec("warning", "build", "Tailor before applying to weaker matches",
                $"Applications in your {lowBand.Band}% band haven't led to callbacks. Tailor your resume or focus on closer-matched roles."));

        // Best-performing resume.
        var resumeIds = applied.Where(j => j.ResumeId != null).Select(j => j.ResumeId!).Distinct().ToList();
        if (resumeIds.Count > 1)
        {
            var names = await _db.Resumes.AsNoTracking().Where(r => resumeIds.Contains(r.Id))
                .ToDictionaryAsync(r => r.Id, r => r.Name ?? r.FileName);
            var top = applied.Where(j => j.ResumeId != null).GroupBy(j => j.ResumeId!)
                .Where(g => g.Count() >= 2)
                .Select(g => new { Name = names.GetValueOrDefault(g.Key, "a resume"), Rate = (double)Callbacks(g) / g.Count() })
                .OrderByDescending(x => x.Rate).FirstOrDefault();
            if (top is { Rate: > 0 })
                recs.Add(Rec("positive", "description", $"Lead with your “{top.Name}” resume",
                    $"It's converting to callbacks {(int)Math.Round(top.Rate * 100)}% of the time — use it as your base and tailor from there."));
        }

        if (recs.Count == 0)
            recs.Add(Rec("info", "insights", "Keep tracking outcomes",
                "As you update application statuses, we'll surface which match levels and resumes get you callbacks."));

        return new { hasData = true, recommendations = recs };
    }

    private static object Rec(string tone, string icon, string title, string detail)
        => new { tone, icon, title, detail };

    private static string? BuildOutcomeInsight(IReadOnlyList<BandRow> byMatchBand)
    {
        if (byMatchBand.Count < 2) return null;
        var high = byMatchBand[0];
        var low = byMatchBand[^1];
        if (high.Applied < 2 || low.Applied < 2) return null;
        if (high.CallbackRate > low.CallbackRate)
        {
            var mult = low.CallbackRate > 0 ? Math.Round(high.CallbackRate / low.CallbackRate, 1) : 0;
            return mult >= 1.5
                ? $"Applications with a {high.Band}% match get callbacks {mult}× more often than {low.Band}% ones — aim higher before applying."
                : $"Higher-match applications ({high.Band}%) are getting more callbacks than lower-match ones ({low.Band}%).";
        }
        return null;
    }

    public async Task DeleteTrackerEntry(string userId, string id)
    {
        var entry = await _db.JobTrackers.FirstOrDefaultAsync(t => t.Id == id && t.UserId == userId);
        if (entry == null) throw new ForbiddenException("Not found or access denied");
        _db.JobTrackers.Remove(entry);
        await _db.SaveChangesAsync();
    }

    // ── 5d: Outreach Draft Generator ──────────────────────────────────────────

    public async Task<object> GenerateOutreachDraft(string userId, GenerateOutreachDto dto)
    {
        // Validate ownership of tracker entry
        var job = await _db.JobTrackers.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == dto.JobTrackerId && t.UserId == userId);
        if (job == null) throw new ForbiddenException("Job tracker entry not found or access denied");

        // Validate ownership of resume
        var resume = await _db.Resumes.AsNoTracking()
            .FirstOrDefaultAsync(r => r.Id == dto.ResumeId && r.UserId == userId);
        if (resume == null) throw new ForbiddenException("Resume not found or access denied");

        var skills = JsonUtil.StringList(resume.Skills);
        var channelLabel = dto.Channel == "linkedin" ? "LinkedIn DM" : "cold email";
        var noSubjectNote = dto.Channel == "linkedin" ? "No subject line for DMs." : "";
        var summary = resume.Summary ?? "";

        var prompt = $@"You are {resume.Name ?? "a job seeker"}, a {resume.SeniorityLevel} {(skills.Count > 0 ? skills[0] : "software")} developer.
Write a short {channelLabel} to {dto.RecipientName ?? "a team member"} who is a {dto.RecipientRole ?? "professional"} at {job.Company}.
You are interested in their {job.Title} role.
Your top skills: {string.Join(", ", skills.Take(6))}.
One-line background: {summary.Substring(0, Math.Min(summary.Length, 150))}.
Tone: {dto.Tone}. Under 120 words. No filler phrases. {noSubjectNote}
Return plain text only.";

        var draft = await _ai.GenerateText(AiModels.Parser, prompt);

        var saved = new OutreachDraft
        {
            JobTrackerId = dto.JobTrackerId,
            UserId = userId,
            RecipientName = dto.RecipientName,
            RecipientRole = dto.RecipientRole,
            Channel = dto.Channel,
            Tone = dto.Tone,
            Draft = draft,
        };
        _db.OutreachDrafts.Add(saved);
        await _db.SaveChangesAsync();

        return new { id = saved.Id, draft = saved.Draft };
    }

    public async Task<List<OutreachDraft>> GetOutreachDrafts(string userId, string jobTrackerId)
    {
        var job = await _db.JobTrackers.AsNoTracking()
            .FirstOrDefaultAsync(t => t.Id == jobTrackerId && t.UserId == userId);
        if (job == null) throw new ForbiddenException("Not found or access denied");

        return await _db.OutreachDrafts.AsNoTracking()
            .Where(d => d.JobTrackerId == jobTrackerId)
            .OrderByDescending(d => d.CreatedAt)
            .ToListAsync();
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    private static double? NumOrNull(JsonNode? node)
    {
        if (node is JsonValue v)
        {
            if (v.TryGetValue<double>(out var d)) return d;
            if (v.TryGetValue<string>(out var s) && double.TryParse(s, out var p)) return p;
        }
        return null;
    }

    private static string FormatLocation(string? city, string? state, string? country)
    {
        var parts = new[] { city, state, country }.Where(x => !string.IsNullOrEmpty(x)).ToList();
        return parts.Count > 0 ? string.Join(", ", parts) : "India";
    }

    private static string? FormatSalary(double? min, double? max, string? currency)
    {
        if (min == null && max == null) return null;
        var sym = currency is "INR" or "₹" ? "₹" : (currency ?? "");
        if (min != null && max != null)
            return $"{sym}{(min.Value / 100000):F1}L – {sym}{(max.Value / 100000):F1}L";
        if (min != null) return $"{sym}{(min.Value / 100000):F1}L+";
        return null;
    }

    private static string DetectSource(string url)
    {
        if (url.Contains("linkedin.com")) return "linkedin";
        if (url.Contains("naukri.com")) return "naukri";
        if (url.Contains("indeed.com")) return "indeed";
        if (url.Contains("glassdoor.com")) return "glassdoor";
        return "jsearch";
    }

    private static List<string> ExtractTags(string text, List<string> skills)
    {
        var lower = text.ToLowerInvariant();
        return skills.Where(s => lower.Contains(s.ToLowerInvariant())).Take(6).ToList();
    }

    private static int ScoreJob(string text, List<string> skills, double baseScore)
    {
        var lower = text.ToLowerInvariant();
        var matched = skills.Count(s => lower.Contains(s.ToLowerInvariant()));
        var ratio = skills.Count > 0 ? (double)matched / skills.Count : 0;
        return (int)Math.Round(baseScore * 0.5 + ratio * 100 * 0.5);
    }

    private static string? RelativeTimeOrNull(string? dateStr)
    {
        if (string.IsNullOrEmpty(dateStr) || !DateTimeOffset.TryParse(dateStr, out var date)) return null;
        var days = (int)Math.Floor((DateTimeOffset.UtcNow - date).TotalDays);
        if (days <= 0) return "Today";
        if (days == 1) return "Yesterday";
        if (days < 7) return $"{days}d ago";
        if (days < 30) return $"{days / 7}w ago";
        return $"{days / 30}mo ago";
    }
}
