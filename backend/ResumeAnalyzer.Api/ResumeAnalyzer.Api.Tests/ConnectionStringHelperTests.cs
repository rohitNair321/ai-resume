using Npgsql;
using ResumeAnalyzer.Api.Common;
using Xunit;

namespace ResumeAnalyzer.Api.Tests;

public class ConnectionStringHelperTests
{
    [Fact]
    public void ParsesSupabasePoolerUrl_WithAtSignInPassword()
    {
        // Password contains '@', so the URL has two '@'. Use example-only credentials.
        var url = "postgresql://test.project:example-password@@pooler.example.com:5432/postgres";

        var b = new NpgsqlConnectionStringBuilder(ConnectionStringHelper.ToNpgsql(url));

        Assert.Equal("pooler.example.com", b.Host);
        Assert.Equal(5432, b.Port);
        Assert.Equal("test.project", b.Username);
        Assert.Equal("example-password@", b.Password);
        Assert.Equal("postgres", b.Database);
        Assert.Equal(SslMode.Require, b.SslMode);
    }

    [Fact]
    public void ParsesUrl_WithColonInPassword()
    {
        // Password may also contain ':' — must split userinfo on the FIRST colon only.
        var url = "postgres://user:pa:ss@host.example.com:6543/mydb";

        var b = new NpgsqlConnectionStringBuilder(ConnectionStringHelper.ToNpgsql(url));

        Assert.Equal("host.example.com", b.Host);
        Assert.Equal(6543, b.Port);
        Assert.Equal("user", b.Username);
        Assert.Equal("pa:ss", b.Password);
    }

    [Fact]
    public void PercentEncodedPassword_IsDecoded()
    {
        var url = "postgresql://user:p%40ss@host:5432/db"; // %40 = '@'
        var b = new NpgsqlConnectionStringBuilder(ConnectionStringHelper.ToNpgsql(url));
        Assert.Equal("p@ss", b.Password);
    }

    [Fact]
    public void DefaultsPortAndDatabase_WhenOmitted()
    {
        var url = "postgres://user:pass@host/";
        var b = new NpgsqlConnectionStringBuilder(ConnectionStringHelper.ToNpgsql(url));
        Assert.Equal(5432, b.Port);
        Assert.Equal("postgres", b.Database);
    }

    [Fact]
    public void KeyValueString_PassesThrough_AndForcesSsl()
    {
        var kv = "Host=localhost;Port=5432;Database=db;Username=u;Password=p;SSL Mode=Disable";
        var b = new NpgsqlConnectionStringBuilder(ConnectionStringHelper.ToNpgsql(kv));
        Assert.Equal("localhost", b.Host);
        Assert.Equal("u", b.Username);
        Assert.Equal(SslMode.Require, b.SslMode); // Disable is upgraded to Require
    }
}
