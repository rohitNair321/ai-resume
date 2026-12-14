using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using ResumeAnalyzer.Api.Common;
using ResumeAnalyzer.Api.Data;
using System.Security.Claims;

namespace ResumeAnalyzer.Api.Modules.Auth;

// Guards — port of backend/src/modules/auth/auth.guard.ts.
// Resolved session/user are stashed in HttpContext.Items and read via extensions below.

public static class HttpContextAuthExtensions
{
    public const string SessionKey = "prepai.session";
    public const string UserKey = "prepai.user";

    public static Session? CurrentSession(this HttpContext ctx)
        => ctx.Items.TryGetValue(SessionKey, out var s) ? s as Session : null;

    public static User? CurrentUser(this HttpContext ctx)
        => ctx.Items.TryGetValue(UserKey, out var u) ? u as User : null;

    /// <summary>Current user — throws if the guard did not run (programming error).</summary>
    public static User RequiredUser(this HttpContext ctx)
        => ctx.CurrentUser() ?? throw new UnauthorizedException("Login required");
}

/// <summary>Requires any session (guest or authenticated); auto-creates a guest session.</summary>
public class SessionGuardAttribute : TypeFilterAttribute
{
    public SessionGuardAttribute() : base(typeof(SessionGuardFilter)) { }

    private class SessionGuardFilter : IAsyncAuthorizationFilter
    {
        private readonly SessionService _sessions;
        public SessionGuardFilter(SessionService sessions) => _sessions = sessions;

        public async Task OnAuthorizationAsync(AuthorizationFilterContext context)
        {
            var session = await _sessions.GetOrCreate(context.HttpContext.Request, context.HttpContext.Response);
            if (session == null) throw new UnauthorizedException("No session");
            if (session.User?.Role == "BANNED") throw new ForbiddenException("Your account has been suspended.");
            context.HttpContext.Items[HttpContextAuthExtensions.SessionKey] = session;
            if (session.User != null) context.HttpContext.Items[HttpContextAuthExtensions.UserKey] = session.User;
        }
    }
}

/// <summary>Requires an authenticated user (not guest).</summary>
public class AuthGuardAttribute : TypeFilterAttribute
{
    public AuthGuardAttribute() : base(typeof(AuthGuardFilter)) { }

    private class AuthGuardFilter : IAsyncAuthorizationFilter
    {
        private readonly SessionService _sessions;
        public AuthGuardFilter(SessionService sessions) => _sessions = sessions;

        public async Task OnAuthorizationAsync(AuthorizationFilterContext context)
        {
            var session = await _sessions.GetSession(context.HttpContext.Request);
            if (session?.UserId == null) throw new UnauthorizedException("Login required");
            if (session.User?.Role == "BANNED") throw new ForbiddenException("Your account has been suspended.");

            context.HttpContext.Items[HttpContextAuthExtensions.SessionKey] = session;
            context.HttpContext.Items[HttpContextAuthExtensions.UserKey] = session.User;
        }
    }
}

/// <summary>Requires ADMIN or SUPER_ADMIN role.</summary>
public class AdminGuardAttribute : TypeFilterAttribute
{
    public AdminGuardAttribute() : base(typeof(AdminGuardFilter)) { }

    private class AdminGuardFilter : IAsyncAuthorizationFilter
    {
        private readonly SessionService _sessions;
        public AdminGuardFilter(SessionService sessions) => _sessions = sessions;

        public async Task OnAuthorizationAsync(AuthorizationFilterContext context)
        {
            var session = await _sessions.GetSession(context.HttpContext.Request);
            if (session?.UserId == null) throw new UnauthorizedException("Login required");
            var user = session.User ?? throw new ForbiddenException("Admin access required");
            if (user.Role is not ("ADMIN" or "SUPER_ADMIN"))
                throw new ForbiddenException("Admin access required");

            context.HttpContext.Items[HttpContextAuthExtensions.SessionKey] = session;
            context.HttpContext.Items[HttpContextAuthExtensions.UserKey] = user;
            context.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity(
                new[]
                {
                    new Claim(ClaimTypes.NameIdentifier, user.Id),
                    new Claim(ClaimTypes.Name, user.DisplayName ?? user.Name ?? user.Email),
                    new Claim(ClaimTypes.Role, user.Role),
                },
                authenticationType: "PrepAISession"));
        }
    }
}

/// <summary>Requires SUPER_ADMIN role.</summary>
public class SuperAdminGuardAttribute : TypeFilterAttribute
{
    public SuperAdminGuardAttribute() : base(typeof(SuperAdminGuardFilter)) { }

    private class SuperAdminGuardFilter : IAsyncAuthorizationFilter
    {
        private readonly SessionService _sessions;
        public SuperAdminGuardFilter(SessionService sessions) => _sessions = sessions;

        public async Task OnAuthorizationAsync(AuthorizationFilterContext context)
        {
            var session = await _sessions.GetSession(context.HttpContext.Request);
            if (session?.UserId == null) throw new UnauthorizedException("Login required");
            if (session.User?.Role != "SUPER_ADMIN") throw new ForbiddenException("Super admin access required");

            context.HttpContext.Items[HttpContextAuthExtensions.SessionKey] = session;
            context.HttpContext.Items[HttpContextAuthExtensions.UserKey] = session.User;
        }
    }
}
