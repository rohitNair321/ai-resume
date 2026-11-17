namespace ResumeAnalyzer.Api.Common;

/// <summary>
/// HTTP exception with a status code. Mirrors NestJS HttpException semantics —
/// the error middleware serializes these as { statusCode, message, error }.
/// </summary>
public class ApiException : Exception
{
    public int StatusCode { get; }
    public string Error { get; }

    public ApiException(int statusCode, string message, string error) : base(message)
    {
        StatusCode = statusCode;
        Error = error;
    }
}

public class BadRequestException : ApiException
{
    public BadRequestException(string message) : base(400, message, "Bad Request") { }
}

public class UnauthorizedException : ApiException
{
    public UnauthorizedException(string message = "Unauthorized") : base(401, message, "Unauthorized") { }
}

public class ForbiddenException : ApiException
{
    public ForbiddenException(string message = "Forbidden") : base(403, message, "Forbidden") { }
}

public class NotFoundException : ApiException
{
    public NotFoundException(string message = "Not Found") : base(404, message, "Not Found") { }
}

public class ConflictException : ApiException
{
    public ConflictException(string message = "Conflict") : base(409, message, "Conflict") { }
}

/// <summary>
/// A plan limit or feature gate was hit. Serialized as HTTP 402 with `upgrade: true`
/// and the metric, so the frontend can pop the pricing/upgrade modal.
/// </summary>
public class QuotaExceededException : ApiException
{
    public string? Metric { get; }

    public QuotaExceededException(string message, string? metric = null)
        : base(402, message, "Payment Required")
    {
        Metric = metric;
    }
}
