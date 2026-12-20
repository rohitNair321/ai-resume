using Microsoft.AspNetCore.Http;
using ResumeAnalyzer.Api.Modules.Auth;
using Xunit;

namespace ResumeAnalyzer.Api.Tests;

public class SessionTokenTests
{
    [Fact]
    public void ReadToken_PrefersCookieOverBearerWhenBothPresent()
    {
        var ctx = new DefaultHttpContext();
        ctx.Request.Headers.Cookie = $"{SessionService.CookieName}=cookie_token_1234567890abcdef";
        ctx.Request.Headers.Authorization = "Bearer bearer_token_1234567890abcdef";

        var token = SessionService.ReadToken(ctx.Request);

        Assert.Equal("cookie_token_1234567890abcdef", token);
    }

    [Fact]
    public void ReadToken_FallsBackToBearerWhenMobileBrowserDropsCookie()
    {
        var ctx = new DefaultHttpContext();
        ctx.Request.Headers.Authorization = "Bearer mobile_bearer_token_0123456789abcdef";

        var token = SessionService.ReadToken(ctx.Request);

        Assert.Equal("mobile_bearer_token_0123456789abcdef", token);
    }

    [Theory]
    [InlineData("")]
    [InlineData("Basic dXNlcjpwYXNz")]
    [InlineData("Bearer short")]
    public void ReadToken_IgnoresInvalidOrShortAuthorizationHeaders(string header)
    {
        var ctx = new DefaultHttpContext();
        if (!string.IsNullOrEmpty(header))
            ctx.Request.Headers.Authorization = header;

        var token = SessionService.ReadToken(ctx.Request);

        Assert.Null(token);
    }
}
