using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;

namespace ResumeAnalyzer.Api.Core.Storage;

/// <summary>
/// Production driver: Supabase Storage (native REST API). Uploads objects to a
/// public bucket and returns the public object URL. The bucket is auto-created
/// (public) on first use, so no manual dashboard step is required. Config under
/// `Storage:Supabase`; auth uses the project's service_role key.
/// </summary>
public class SupabaseStorage : IFileStorage
{
    private readonly IHttpClientFactory _httpFactory;
    private readonly IConfiguration _config;
    private readonly ILogger<SupabaseStorage> _logger;

    private readonly SemaphoreSlim _ensureLock = new(1, 1);
    private bool _bucketEnsured;

    public SupabaseStorage(IHttpClientFactory httpFactory, IConfiguration config, ILogger<SupabaseStorage> logger)
    {
        _httpFactory = httpFactory;
        _config = config;
        _logger = logger;
    }

    // Config read lazily (not in ctor) so resolving this service for non-upload
    // requests never fails just because the key isn't configured yet.
    private string ProjectUrl => Require("Storage:Supabase:ProjectUrl").TrimEnd('/');
    private string ServiceKey => Require("Storage:Supabase:ServiceRoleKey");
    private string BucketName => _config["Storage:Supabase:Bucket"] is { Length: > 0 } b ? b : "uploads";

    public async Task<string> SaveAsync(string key, byte[] content, string contentType)
    {
        var projectUrl = ProjectUrl;
        var bucket = BucketName;
        await EnsureBucketAsync(projectUrl, bucket);

        using var req = new HttpRequestMessage(HttpMethod.Post,
            $"{projectUrl}/storage/v1/object/{bucket}/{key}");
        AddAuth(req);
        req.Headers.TryAddWithoutValidation("x-upsert", "true"); // overwrite if key exists
        req.Content = new ByteArrayContent(content);
        req.Content.Headers.ContentType = new MediaTypeHeaderValue(contentType);

        using var res = await Client().SendAsync(req);
        if (!res.IsSuccessStatusCode)
        {
            var body = await res.Content.ReadAsStringAsync();
            throw new Exception($"Supabase Storage upload failed ({(int)res.StatusCode}): {body}");
        }

        // Public bucket → stable public URL
        return $"{projectUrl}/storage/v1/object/public/{bucket}/{key}";
    }

    private async Task EnsureBucketAsync(string projectUrl, string bucket)
    {
        if (_bucketEnsured) return;
        await _ensureLock.WaitAsync();
        try
        {
            if (_bucketEnsured) return;

            using (var getReq = new HttpRequestMessage(HttpMethod.Get, $"{projectUrl}/storage/v1/bucket/{bucket}"))
            {
                AddAuth(getReq);
                using var getRes = await Client().SendAsync(getReq);
                if (getRes.IsSuccessStatusCode) { _bucketEnsured = true; return; }
                if (getRes.StatusCode != HttpStatusCode.NotFound && getRes.StatusCode != HttpStatusCode.BadRequest)
                {
                    var body = await getRes.Content.ReadAsStringAsync();
                    throw new Exception($"Supabase Storage bucket check failed ({(int)getRes.StatusCode}): {body}");
                }
            }

            var payload = new JsonObject { ["id"] = bucket, ["name"] = bucket, ["public"] = true };
            using var createReq = new HttpRequestMessage(HttpMethod.Post, $"{projectUrl}/storage/v1/bucket");
            AddAuth(createReq);
            createReq.Content = new StringContent(payload.ToJsonString(), Encoding.UTF8, "application/json");

            using var createRes = await Client().SendAsync(createReq);
            // 409 = already exists (raced with another instance) → fine
            if (!createRes.IsSuccessStatusCode && createRes.StatusCode != HttpStatusCode.Conflict)
            {
                var body = await createRes.Content.ReadAsStringAsync();
                throw new Exception($"Supabase Storage bucket create failed ({(int)createRes.StatusCode}): {body}");
            }

            _logger.LogInformation("[Storage] Supabase bucket '{Bucket}' ready (public)", bucket);
            _bucketEnsured = true;
        }
        finally
        {
            _ensureLock.Release();
        }
    }

    private void AddAuth(HttpRequestMessage req)
    {
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", ServiceKey);
        req.Headers.TryAddWithoutValidation("apikey", ServiceKey);
    }

    private HttpClient Client() => _httpFactory.CreateClient();

    private string Require(string path)
        => _config[path] is { Length: > 0 } v
            ? v
            : throw new InvalidOperationException(
                $"Missing config {path} (env var {path.Replace(":", "__")}) — required for the Supabase storage provider.");
}
