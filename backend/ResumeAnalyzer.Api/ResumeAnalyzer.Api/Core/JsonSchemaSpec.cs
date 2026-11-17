using System.Text.Json;
using System.Text.Json.Nodes;

namespace ResumeAnalyzer.Api.Core;

/// <summary>
/// A pragmatic JSON shape spec (Phase 13.4) — enough to enforce the structure our AI
/// prompts ask for, without pulling a full JSON-Schema library. Doubles as:
///   - a validator (<see cref="Validate"/>) used to accept/retry model output, and
///   - an Ollama `format` schema (<see cref="ToOllamaFormat"/>) for model-side enforcement.
/// </summary>
public class JsonSchemaSpec
{
    public enum JKind { Object, Array, String, Number, Bool, Any }

    public record Field(string Key, JKind Kind, bool Required, string[]? ItemKeys = null, string[]? ItemArrayKeys = null);

    public string Name { get; init; } = "result";
    public List<Field> Fields { get; } = new();

    public JsonSchemaSpec Require(string key, JKind kind, string[]? itemKeys = null)
    {
        Fields.Add(new Field(key, kind, true, itemKeys));
        return this;
    }

    public JsonSchemaSpec Optional(string key, JKind kind, string[]? itemKeys = null)
    {
        Fields.Add(new Field(key, kind, false, itemKeys));
        return this;
    }

    public JsonSchemaSpec RequireObjects(string key, string[] stringKeys, string[] stringArrayKeys)
    {
        Fields.Add(new Field(key, JKind.Array, true, stringKeys, stringArrayKeys));
        return this;
    }

    /// <summary>Returns a list of human-readable errors; empty means the node conforms.</summary>
    public List<string> Validate(JsonNode? node)
    {
        var errors = new List<string>();
        if (node is not JsonObject obj)
        {
            errors.Add("root: expected a JSON object");
            return errors;
        }

        foreach (var f in Fields)
        {
            var present = obj.TryGetPropertyValue(f.Key, out var val) && val is not null;
            if (!present)
            {
                if (f.Required) errors.Add($"{f.Key}: required field is missing");
                continue;
            }
            if (!KindMatches(val!, f.Kind))
            {
                errors.Add($"{f.Key}: expected {f.Kind}");
                continue;
            }
            // Array-of-object item shape
            if (f.Kind == JKind.Array && f.ItemKeys is { Length: > 0 } && val is JsonArray arr)
            {
                for (var i = 0; i < arr.Count; i++)
                {
                    if (arr[i] is not JsonObject item)
                    {
                        errors.Add($"{f.Key}[{i}]: expected an object");
                        continue;
                    }
                    foreach (var ik in f.ItemKeys)
                        if (!item.TryGetPropertyValue(ik, out var iv) || iv is not JsonValue value || !value.TryGetValue<string>(out _))
                            errors.Add($"{f.Key}[{i}].{ik}: required item field is missing");
                    if (f.ItemArrayKeys is { Length: > 0 })
                    {
                        foreach (var ak in f.ItemArrayKeys)
                        {
                            if (!item.TryGetPropertyValue(ak, out var av) || av is not JsonArray values ||
                                values.Any(v => v is not JsonValue stringValue || !stringValue.TryGetValue<string>(out _)))
                                errors.Add($"{f.Key}[{i}].{ak}: expected an array of strings");
                        }
                    }
                }
            }
        }
        return errors;
    }

    public bool IsValid(JsonNode? node) => Validate(node).Count == 0;

    private static bool KindMatches(JsonNode node, JKind kind) => kind switch
    {
        JKind.Any => true,
        JKind.Object => node is JsonObject,
        JKind.Array => node is JsonArray,
        JKind.String => node is JsonValue v1 && v1.TryGetValue<string>(out _),
        JKind.Bool => node is JsonValue v2 && v2.TryGetValue<bool>(out _),
        JKind.Number => node is JsonValue v3 && (v3.TryGetValue<double>(out _) || v3.TryGetValue<long>(out _)),
        _ => true,
    };

    // ── Ollama native structured output (format = JSON schema) ─────────────────

    /// <summary>Builds a JSON-Schema object Ollama accepts in its `format` field.</summary>
    public JsonNode ToOllamaFormat()
    {
        var properties = new JsonObject();
        var required = new JsonArray();
        foreach (var f in Fields)
        {
            properties[f.Key] = SchemaForField(f);
            if (f.Required) required.Add(f.Key);
        }
        return new JsonObject
        {
            ["type"] = "object",
            ["properties"] = properties,
            ["required"] = required,
        };
    }

    private static JsonNode SchemaForField(Field f) => f.Kind switch
    {
        JKind.String => new JsonObject { ["type"] = "string" },
        JKind.Number => new JsonObject { ["type"] = "number" },
        JKind.Bool => new JsonObject { ["type"] = "boolean" },
        JKind.Object => new JsonObject { ["type"] = "object" },
        JKind.Array => new JsonObject
        {
            ["type"] = "array",
            ["items"] = f.ItemKeys is { Length: > 0 }
                ? new JsonObject
                {
                    ["type"] = "object",
                    ["properties"] = ItemProps(f.ItemKeys, f.ItemArrayKeys),
                    ["required"] = new JsonArray(f.ItemKeys.Concat(f.ItemArrayKeys ?? Array.Empty<string>())
                        .Select(k => (JsonNode)JsonValue.Create(k)!).ToArray()),
                }
                : new JsonObject { ["type"] = "string" },
        },
        _ => new JsonObject { ["type"] = "string" },
    };

    private static JsonObject ItemProps(string[] keys, string[]? arrayKeys)
    {
        var o = new JsonObject();
        foreach (var k in keys) o[k] = new JsonObject { ["type"] = "string" };
        foreach (var k in arrayKeys ?? Array.Empty<string>())
            o[k] = new JsonObject { ["type"] = "array", ["items"] = new JsonObject { ["type"] = "string" } };
        return o;
    }
}
