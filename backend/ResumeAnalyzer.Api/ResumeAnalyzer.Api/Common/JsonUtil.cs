using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace ResumeAnalyzer.Api.Common;

public static class JsonUtil
{
    public static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    /// <summary>Parse a JSON string into a JsonNode; returns fallback on failure.</summary>
    public static JsonNode ParseOr(string? json, string fallback)
    {
        if (string.IsNullOrWhiteSpace(json)) return JsonNode.Parse(fallback)!;
        try { return JsonNode.Parse(json) ?? JsonNode.Parse(fallback)!; }
        catch { return JsonNode.Parse(fallback)!; }
    }

    public static JsonArray AsArray(JsonNode? node) => node as JsonArray ?? new JsonArray();

    /// <summary>Extract a string list from a JsonNode array.</summary>
    public static List<string> StringList(JsonNode? node)
    {
        var list = new List<string>();
        if (node is JsonArray arr)
        {
            foreach (var item in arr)
            {
                var s = item?.GetValue<object>()?.ToString() ?? item?.ToString();
                if (item is JsonValue v && v.TryGetValue<string>(out var str)) s = str;
                if (!string.IsNullOrWhiteSpace(s)) list.Add(s!);
            }
        }
        return list;
    }

    public static string Str(JsonNode? node, string key, string fallback = "")
        => node?[key]?.ToString() ?? fallback;

    public static string? StrOrNull(JsonNode? node, string key)
    {
        var v = node?[key];
        if (v is null) return null;
        var s = v.ToString();
        return string.IsNullOrWhiteSpace(s) ? null : s;
    }

    public static double Num(JsonNode? node, string key, double fallback = 0)
    {
        var v = node?[key];
        if (v is JsonValue jv)
        {
            if (jv.TryGetValue<double>(out var d)) return d;
            if (jv.TryGetValue<string>(out var s) && double.TryParse(s, out var p)) return p;
        }
        return fallback;
    }

    /// <summary>Deep-clone a node so it can be attached to a new parent.</summary>
    public static JsonNode? Clone(JsonNode? node) => node?.DeepClone();
}

/// <summary>
/// Serializes DateTime as UTC ISO-8601 with trailing Z (matches Prisma's output),
/// so the Angular frontend parses dates identically to the NestJS backend.
/// </summary>
public class UtcDateTimeConverter : JsonConverter<DateTime>
{
    public override DateTime Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        => reader.GetDateTime();

    public override void Write(Utf8JsonWriter writer, DateTime value, JsonSerializerOptions options)
    {
        var utc = value.Kind == DateTimeKind.Unspecified
            ? DateTime.SpecifyKind(value, DateTimeKind.Utc)
            : value.ToUniversalTime();
        writer.WriteStringValue(utc.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'"));
    }
}
