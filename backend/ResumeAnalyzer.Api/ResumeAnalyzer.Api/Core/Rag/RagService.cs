using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Data;

namespace ResumeAnalyzer.Api.Core.Rag;

public record RagChunk(string Kind, string Text);
public record RagResult(string Text, string Kind, string ResumeId, double Score);

/// <summary>
/// Phase 13.1 — indexes a user's own resume content into the vector store and
/// retrieves it by semantic similarity. This is the grounding source for 13.2
/// (tailoring/cover letters written from the user's real bullets, not invented ones).
/// Every point is tagged with userId so retrieval is always scoped to the owner.
/// </summary>
public class RagService
{
    private const int MinChunkLength = 30;

    private readonly AppDbContext _db;
    private readonly EmbeddingService _embed;
    private readonly QdrantService _qdrant;
    private readonly RerankService _rerank;
    private readonly IConfiguration _config;
    private readonly ILogger<RagService> _logger;

    public RagService(AppDbContext db, EmbeddingService embed, QdrantService qdrant,
        RerankService rerank, IConfiguration config, ILogger<RagService> logger)
    {
        _db = db;
        _embed = embed;
        _qdrant = qdrant;
        _rerank = rerank;
        _config = config;
        _logger = logger;
    }

    public bool Enabled => _config.GetValue("Rag:Enabled", true);

    // ── Indexing ──────────────────────────────────────────────────────────────

    /// <summary>Chunk + embed + upsert a resume. Re-indexing replaces prior vectors.</summary>
    public async Task<int> IndexResume(string resumeId, string userId)
    {
        var resume = await _db.Resumes.AsNoTracking().FirstOrDefaultAsync(r => r.Id == resumeId);
        if (resume == null) throw new NotFoundException("Resume not found");
        if (resume.UserId != null && resume.UserId != userId) throw new ForbiddenException();

        var chunks = BuildChunks(resume);
        if (chunks.Count == 0)
        {
            _logger.LogInformation("[Rag] resume {Id} produced no chunks — nothing indexed", resumeId);
            return 0;
        }

        await _qdrant.EnsureCollection(_embed.Dimensions);
        // Drop previous vectors for this resume so a re-index never duplicates.
        await _qdrant.DeleteByPayload(new Dictionary<string, string> { ["resumeId"] = resumeId });

        var vectors = await _embed.EmbedBatch(chunks.Select(c => c.Text).ToList(), EmbedKind.Passage);

        var points = new List<VectorPoint>();
        for (var i = 0; i < chunks.Count && i < vectors.Count; i++)
        {
            if (vectors[i].Length == 0) continue;
            points.Add(new VectorPoint(
                Guid.NewGuid().ToString(),
                vectors[i],
                new JsonObject
                {
                    ["userId"] = userId,
                    ["resumeId"] = resumeId,
                    ["kind"] = chunks[i].Kind,
                    ["text"] = chunks[i].Text,
                }));
        }

        await _qdrant.Upsert(points);
        _logger.LogInformation("[Rag] indexed {Count} chunks for resume {Id}", points.Count, resumeId);
        return points.Count;
    }

    /// <summary>Index the resume only if it has no vectors yet (lazy, self-healing).</summary>
    public async Task EnsureIndexed(string resumeId, string userId)
    {
        await _qdrant.EnsureCollection(_embed.Dimensions);
        var count = await _qdrant.Count(new Dictionary<string, string> { ["resumeId"] = resumeId });
        if (count == 0) await IndexResume(resumeId, userId);
    }

    /// <summary>
    /// Grounding for generation (13.2): the user's own resume lines most relevant to a
    /// query (e.g. the target JD). Fully guarded — RAG being off/unreachable never breaks
    /// generation; the caller just falls back to un-grounded output.
    /// </summary>
    public async Task<List<string>> RetrieveGrounding(string userId, string resumeId, string query, int limit = 6)
    {
        if (!Enabled) return new List<string>();
        try
        {
            await EnsureIndexed(resumeId, userId);
            var hits = await Search(userId, query, limit, resumeId);
            return hits.Select(h => h.Text).Where(t => !string.IsNullOrWhiteSpace(t)).ToList();
        }
        catch (Exception ex)
        {
            _logger.LogWarning("[Rag] grounding retrieval failed (degrading to un-grounded): {Msg}", ex.Message);
            return new List<string>();
        }
    }

    // ── Retrieval ─────────────────────────────────────────────────────────────

    /// <summary>Semantic search over this user's own indexed content.</summary>
    public async Task<List<RagResult>> Search(string userId, string query, int limit = 5, string? resumeId = null)
    {
        if (string.IsNullOrWhiteSpace(query)) return new List<RagResult>();

        await _qdrant.EnsureCollection(_embed.Dimensions);
        var vector = await _embed.Embed(query, EmbedKind.Query);
        if (vector.Length == 0) return new List<RagResult>();

        var filter = new Dictionary<string, string> { ["userId"] = userId };
        if (!string.IsNullOrEmpty(resumeId)) filter["resumeId"] = resumeId;

        // With the reranker on, over-fetch by cosine then let the cross-encoder re-order
        // and trim to `limit`; otherwise fetch exactly `limit` (13.6).
        var fetchK = _rerank.Enabled ? Math.Min(Math.Max(limit * 5, limit), 50) : limit;
        var hits = await _qdrant.Search(vector, fetchK, filter);

        if (_rerank.Enabled && hits.Count > 1)
        {
            var order = await _rerank.RankOrder(query, hits.Select(h => h.Text).ToList());
            if (order != null)
            {
                hits = order.Select(i => hits[i]).ToList();
                _logger.LogInformation("[Rag] reranked {Fetch}→{Limit} candidates", fetchK, limit);
            }
        }

        return hits.Take(limit).Select(h => new RagResult(
            h.Text,
            h.Payload["kind"]?.ToString() ?? "",
            h.Payload["resumeId"]?.ToString() ?? "",
            Math.Round(h.Score, 4))).ToList();
    }

    // ── Chunking ──────────────────────────────────────────────────────────────

    /// <summary>
    /// Split a parsed resume into retrievable chunks. Experience bullets are the
    /// valuable grounding unit, so they're split per line; summary/skills are kept whole.
    /// </summary>
    private static List<RagChunk> BuildChunks(Resume resume)
    {
        var chunks = new List<RagChunk>();

        if (!string.IsNullOrWhiteSpace(resume.Summary))
            chunks.Add(new RagChunk("summary", resume.Summary.Trim()));

        var skills = JsonUtil.StringList(resume.Skills);
        if (skills.Count > 0)
            chunks.Add(new RagChunk("skills", string.Join(", ", skills)));

        // Experience bullets are the richest grounding unit. Some resumes only store a
        // short summary string here (e.g. "4+ years"), so when the structured field
        // yields fewer than 3 real bullets, mine the raw resume text for them too.
        var expChunks = SplitBullets(resume.Experience).Select(l => new RagChunk("experience", l)).ToList();
        if (expChunks.Count < 3)
            expChunks.AddRange(SplitBullets(resume.RawText).Select(l => new RagChunk("experience", l)));
        chunks.AddRange(expChunks);

        // De-dupe identical text (resumes repeat lines surprisingly often).
        return chunks
            .GroupBy(c => c.Text, StringComparer.OrdinalIgnoreCase)
            .Select(g => g.First())
            .Take(200)
            .ToList();
    }

    private static IEnumerable<string> SplitBullets(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) yield break;

        foreach (var raw in text.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            var line = raw.Trim().TrimStart('•', '-', '*', '·', '▪', '◦').Trim();
            if (line.Length < MinChunkLength) continue;      // skip headers/noise
            yield return line.Length > 1200 ? line[..1200] : line;
        }
    }
}
