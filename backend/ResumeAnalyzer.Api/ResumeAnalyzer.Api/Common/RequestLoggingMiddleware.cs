using System.Diagnostics;

namespace ResumeAnalyzer.Api.Common;

/// <summary>
/// Assigns each request a correlation id (reused from the X-Correlation-ID header
/// if the caller sent one), opens a logging scope so every log line during the
/// request carries it, echoes it back in the response header, and logs a one-line
/// summary (method, path, status, duration) on completion. Register outermost so
/// the scope also wraps the error-handling middleware.
/// </summary>
public class RequestLoggingMiddleware
{
    private const string HeaderName = "X-Correlation-ID";
    private readonly RequestDelegate _next;
    private readonly ILogger<RequestLoggingMiddleware> _logger;

    public RequestLoggingMiddleware(RequestDelegate next, ILogger<RequestLoggingMiddleware> logger)
    {
        _next = next;
        _logger = logger;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        var correlationId = context.Request.Headers.TryGetValue(HeaderName, out var incoming)
            && !string.IsNullOrWhiteSpace(incoming)
                ? incoming.ToString()
                : Guid.NewGuid().ToString("N")[..12];

        context.Items["CorrelationId"] = correlationId;
        context.Response.OnStarting(() =>
        {
            context.Response.Headers[HeaderName] = correlationId;
            return Task.CompletedTask;
        });

        using var scope = _logger.BeginScope(new Dictionary<string, object>
        {
            ["CorrelationId"] = correlationId,
        });

        var sw = Stopwatch.StartNew();
        try
        {
            await _next(context);
        }
        finally
        {
            sw.Stop();
            var status = context.Response.StatusCode;
            var level = status >= 500 ? LogLevel.Error
                : status >= 400 ? LogLevel.Warning
                : LogLevel.Information;
            _logger.Log(level, "{Method} {Path} -> {Status} in {Elapsed}ms [{Cid}]",
                context.Request.Method, context.Request.Path.Value,
                status, sw.ElapsedMilliseconds, correlationId);
        }
    }
}
