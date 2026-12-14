namespace ResumeAnalyzer.Api.Common;

/// <summary>
/// Converts exceptions into NestJS-style error JSON: { statusCode, message, error }.
/// The Angular frontend depends on this shape.
/// </summary>
public class ErrorHandlingMiddleware
{
    private readonly RequestDelegate _next;
    private readonly ILogger<ErrorHandlingMiddleware> _logger;
    private readonly IHostEnvironment _env;

    public ErrorHandlingMiddleware(
        RequestDelegate next,
        ILogger<ErrorHandlingMiddleware> logger,
        IHostEnvironment env)
    {
        _next = next;
        _logger = logger;
        _env = env;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await _next(context);
        }
        catch (ApiException ex)
        {
            if (context.Response.HasStarted)
            {
                _logger.LogWarning("ApiException after response started: {Message}", ex.Message);
                return;
            }
            context.Response.StatusCode = ex.StatusCode;
            if (ex is QuotaExceededException quota)
            {
                await context.Response.WriteAsJsonAsync(new
                {
                    statusCode = ex.StatusCode,
                    message = ex.Message,
                    error = ex.Error,
                    upgrade = true,          // frontend: show the pricing / upgrade modal
                    metric = quota.Metric,
                });
            }
            else
            {
                await context.Response.WriteAsJsonAsync(new
                {
                    statusCode = ex.StatusCode,
                    message = ex.Message,
                    error = ex.Error,
                });
            }
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Unhandled exception on {Path}", context.Request.Path);
            if (context.Response.HasStarted) return;
            context.Response.StatusCode = 500;
            await context.Response.WriteAsJsonAsync(new
            {
                statusCode = 500,
                message = _env.IsDevelopment()
                    ? ex.Message
                    : "An unexpected error occurred. Please try again.",
                error = "Internal Server Error",
                // Correlation id (set by RequestLoggingMiddleware) so a user can quote
                // it and we can grep the logs for the full stack trace.
                correlationId = context.Items.TryGetValue("CorrelationId", out var cid) ? cid : null,
            });
        }
    }
}
