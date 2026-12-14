namespace ResumeAnalyzer.Api.Core.Storage;

/// <summary>
/// Dev driver: writes to ./uploads/{key}, served back by the /uploads static-file
/// middleware. NOT suitable for Render (disk resets on deploy) — use R2 there.
/// </summary>
public class LocalFileStorage : IFileStorage
{
    private readonly string _backendUrl;
    private readonly string _root;

    public LocalFileStorage(IConfiguration config)
    {
        _backendUrl = (config["App:BackendUrl"] ?? "http://localhost:3000").TrimEnd('/');
        _root = Path.Combine(Directory.GetCurrentDirectory(), "uploads");
    }

    public async Task<string> SaveAsync(string key, byte[] content, string contentType)
    {
        var path = Path.Combine(_root, key.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        await File.WriteAllBytesAsync(path, content);
        return $"{_backendUrl}/uploads/{key}";
    }
}
