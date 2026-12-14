# Backend API (.NET 8) — build context is the `backend/` directory.
# Render: create a Web Service from this Dockerfile; set env vars
# (ConnectionStrings__Default, Ai__*, Storage__*, Email__*, Google__*, App__*, PORT is auto).

FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src

# Restore first (cached unless the csproj changes)
COPY ResumeAnalyzer.Api/ResumeAnalyzer.Api/ResumeAnalyzer.Api.csproj ResumeAnalyzer.Api/ResumeAnalyzer.Api/
RUN dotnet restore ResumeAnalyzer.Api/ResumeAnalyzer.Api/ResumeAnalyzer.Api.csproj

COPY ResumeAnalyzer.Api/ ResumeAnalyzer.Api/
RUN dotnet publish ResumeAnalyzer.Api/ResumeAnalyzer.Api/ResumeAnalyzer.Api.csproj \
    -c Release -o /app/publish /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS runtime
WORKDIR /app
COPY --from=build /app/publish .

# Kestrel binds to $PORT (set by Render) via Program.cs; expose a default for local runs.
ENV ASPNETCORE_ENVIRONMENT=Production
EXPOSE 3000
ENTRYPOINT ["dotnet", "ResumeAnalyzer.Api.dll"]
