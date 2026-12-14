using Npgsql;

namespace ResumeAnalyzer.Api.Common;

public static class ConnectionStringHelper
{
    /// <summary>
    /// Accepts either a libpq URL (postgres://user:pass@host:port/db, as Supabase
    /// and Render hand out) or an already-formed Npgsql key-value string, and returns
    /// a key-value string with SSL enabled (required by Supabase).
    ///
    /// Parsed manually (not via System.Uri) so an unencoded '@' or ':' in the
    /// password — common, and what Supabase passwords often contain — still works:
    /// the host is taken after the LAST '@', the password after the FIRST ':'.
    /// </summary>
    public static string ToNpgsql(string raw)
    {
        raw = raw.Trim();

        var schemeIdx = raw.IndexOf("://", StringComparison.Ordinal);
        var isUrl = schemeIdx >= 0 &&
                    (raw.StartsWith("postgres", StringComparison.OrdinalIgnoreCase));

        if (isUrl)
        {
            var afterScheme = raw[(schemeIdx + 3)..];

            // authority = everything before the first '/'; the rest is db + query
            var slash = afterScheme.IndexOf('/');
            var authority = slash >= 0 ? afterScheme[..slash] : afterScheme;
            var tail = slash >= 0 ? afterScheme[(slash + 1)..] : "";

            var qMark = tail.IndexOf('?');
            var database = qMark >= 0 ? tail[..qMark] : tail;

            // userinfo@host:port — split on the LAST '@' (host cannot contain '@')
            var at = authority.LastIndexOf('@');
            var userInfo = at >= 0 ? authority[..at] : "";
            var hostPort = at >= 0 ? authority[(at + 1)..] : authority;

            // user:password — split on the FIRST ':' (password may contain ':')
            var user = userInfo;
            var password = "";
            var colon = userInfo.IndexOf(':');
            if (colon >= 0)
            {
                user = userInfo[..colon];
                password = userInfo[(colon + 1)..];
            }

            // host:port — port is after the last ':' if numeric
            var host = hostPort;
            var port = 5432;
            var hpColon = hostPort.LastIndexOf(':');
            if (hpColon >= 0 && int.TryParse(hostPort[(hpColon + 1)..], out var parsedPort))
            {
                host = hostPort[..hpColon];
                port = parsedPort;
            }

            var builder = new NpgsqlConnectionStringBuilder
            {
                Host = host,
                Port = port,
                Database = string.IsNullOrEmpty(database) ? "postgres" : Uri.UnescapeDataString(database),
                Username = Uri.UnescapeDataString(user),
                Password = Uri.UnescapeDataString(password),
                SslMode = SslMode.Require,
            };
            return builder.ConnectionString;
        }

        // Already key-value — ensure SSL is on for hosted Postgres.
        var kv = new NpgsqlConnectionStringBuilder(raw);
        if (kv.SslMode == SslMode.Disable) kv.SslMode = SslMode.Require;
        return kv.ConnectionString;
    }
}
