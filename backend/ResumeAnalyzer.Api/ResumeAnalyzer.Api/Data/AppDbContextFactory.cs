using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using ResumeAnalyzer.Api.Common;

namespace ResumeAnalyzer.Api.Data;

/// <summary>
/// Design-time factory used by `dotnet ef` (migrations add / database update).
/// Bypasses Program.cs so the startup auto-migrate never runs during design time.
/// ConnectionStrings:Default must be supplied through appsettings or the environment.
/// </summary>
public class AppDbContextFactory : IDesignTimeDbContextFactory<AppDbContext>
{
    public AppDbContext CreateDbContext(string[] args)
    {
        var config = new ConfigurationBuilder()
            .SetBasePath(Directory.GetCurrentDirectory())
            .AddJsonFile("appsettings.json", optional: true)
            .AddJsonFile("appsettings.Development.json", optional: true)
            .AddEnvironmentVariables()
            .Build();

        var raw = config.GetConnectionString("Default");
        if (string.IsNullOrWhiteSpace(raw))
            throw new InvalidOperationException("Set ConnectionStrings:Default for EF design-time operations.");

        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql(ConnectionStringHelper.ToNpgsql(raw),
                o => o.MigrationsHistoryTable("__EFMigrationsHistory", "prepai"))
            .UseSnakeCaseNamingConvention()
            .Options;

        return new AppDbContext(options);
    }
}
