using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Core.Rag;
using ResumeAnalyzer.Api.Modules.Auth;

namespace ResumeAnalyzer.Api.Modules.Rag;

/// <summary>
/// Phase 13.1 — RAG index/retrieval over the user's own resume content.
/// All routes are scoped to the signed-in user; retrieval can never cross accounts.
/// </summary>
[ApiController]
[Route("rag")]
public class RagController : ControllerBase
{
    private readonly RagService _rag;
    private readonly QdrantService _qdrant;
    private readonly RerankService _rerank;

    public RagController(RagService rag, QdrantService qdrant, RerankService rerank)
    {
        _rag = rag;
        _qdrant = qdrant;
        _rerank = rerank;
    }

    /// <summary>GET /rag/health — is the vector store reachable? (ops/debug)</summary>
    [HttpGet("health")]
    public async Task<IActionResult> Health()
    {
        var ok = await _qdrant.IsHealthy();
        return Ok(new
        {
            statusCode = 200,
            message = "RAG health",
            data = new
            {
                enabled = _rag.Enabled,
                vectorStore = ok ? "up" : "down",
                url = _qdrant.BaseUrl,
                collection = _qdrant.Collection,
                reranker = _rerank.Enabled ? "enabled" : "disabled",  // Phase 13.6
            },
        });
    }

    /// <summary>POST /rag/index/{resumeId} — chunk + embed + upsert a resume's content.</summary>
    [HttpPost("index/{resumeId}")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> Index(string resumeId)
    {
        if (!_rag.Enabled) throw new BadRequestException("RAG is disabled (Rag:Enabled=false)");
        var count = await _rag.IndexResume(resumeId, HttpContext.RequiredUser().Id);
        return Ok(new { statusCode = 200, message = "Resume indexed", data = new { resumeId, chunks = count } });
    }

    /// <summary>GET /rag/search?q=...&amp;limit=5 — semantic search over your own content.</summary>
    [HttpGet("search")]
    [AuthGuard]
    [EnableRateLimiting("ai")]
    public async Task<IActionResult> Search([FromQuery] string q, [FromQuery] int limit = 5, [FromQuery] string? resumeId = null)
    {
        if (!_rag.Enabled) throw new BadRequestException("RAG is disabled (Rag:Enabled=false)");
        if (string.IsNullOrWhiteSpace(q)) throw new BadRequestException("Query 'q' is required");
        if (limit is < 1 or > 25) limit = 5;
        var results = await _rag.Search(HttpContext.RequiredUser().Id, q, limit, resumeId);
        return Ok(new { statusCode = 200, message = "Search completed", data = results });
    }
}
