namespace ResumeAnalyzer.Api.Config;

/// <summary>
/// Task keys resolved to concrete model names per provider via configuration:
///   Ai:{Provider}:Models:{TaskKey}  (e.g. Ai:Ollama:Models:Parser = "llama3",
///   Ai:Nvidia:Models:Parser = "meta/llama-3.1-8b-instruct").
/// Callers pass these keys to AiService; they never hardcode model names.
/// </summary>
public static class AiModels
{
    public const string Parser = "Parser";     // resume parsing, prose generation — speed matters
    public const string Question = "Question"; // technical interview questions + evaluations
    public const string Reasoner = "Reasoner"; // job match scoring, gap analysis, reranking
    public const string Embed = "Embed";       // vector embeddings for RAG (Phase 13.1)
}

public static class QuestionDefaults
{
    public const int BaseCount = 8;
    public const double MaxIncreasePercent = 0.25; // users can request up to 25% more = 10 max
    public const int AbsoluteMax = 10;
    public const int GuestVisible = 2;
}
