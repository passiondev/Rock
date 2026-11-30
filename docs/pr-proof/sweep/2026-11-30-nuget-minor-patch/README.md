# Proof: sweep/2026-11-30-nuget-minor-patch

Linux proof for the same-major NuGet currency bump. Logs in `before/` and `after/` are command output, not a summary. SDK: .NET 9.0.321. `dotnet list` was run after a plain `dotnet restore` with no extra props file. A restore that injects `Microsoft.NETFramework.ReferenceAssemblies` makes `dotnet list` fail with "Unable to read a package reference"; those outputs were not kept.

`RockWeb/web.config` resx paths were rewritten to Linux casing for the build (4 resx files, 106 paths; see `after/resx-case-rewrite-count.txt`) and restored afterward. That rewrite is not in the diff. PreBuild was stubbed with an empty target at `/tmp/rock-build/linux-after.targets` because `Rock.csproj` PreBuild shells out to `cmd.exe`.

## Commands

Restore and list, before the bump and again after the final pins:

```
dotnet restore <project> -p:TargetFrameworks=net472
dotnet list <project> package --vulnerable --include-transitive --framework net472
dotnet list <project> package --outdated --framework net472
```

Projects: `Rock/Rock.csproj`, `Rock.Oidc/Rock.Oidc.csproj`, `Rock.Rest/Rock.Rest.csproj`, `Rock.WebStartup/Rock.WebStartup.csproj`, `Rock.Tests/Rock.Tests.csproj`.

Build, after the resx case rewrite:

```
dotnet build <project> -c Release --no-restore \
  -p:TargetFrameworks=net472 \
  -p:RunAnalyzers=false \
  -p:RunAnalyzersDuringBuild=false \
  -p:EnforceCodeStyleInBuild=false \
  -p:CustomAfterMicrosoftCommonTargets=/tmp/rock-build/linux-after.targets \
  -v:minimal
```

Test:

```
dotnet test Rock.Tests/Rock.Tests.csproj -c Release --no-build --framework net472 --verbosity minimal
```

Cloud Print (Polly.Core):

```
dotnet restore Applications/RockCloudPrint/Rock.CloudPrint.Service/Rock.CloudPrint.Service.csproj
dotnet build Applications/RockCloudPrint/Rock.CloudPrint.Service/Rock.CloudPrint.Service.csproj -c Release --no-restore -v:minimal
```

npm, at the repo root (node v22.23.4). No `package.json` change.

```
npm audit --audit-level=low
npm test
```

`npm test` is the repo stub and exits 1. `stylelint` was not run. This change does not touch stylesheets.

Local CI suite that this pull request's path filter runs:

```
PYTHONPATH=Tests/PrTestEnvironments python3 -m unittest discover -s Tests/PrTestEnvironments -v
```

Result: Ran 706 tests in 10.402s. OK (skipped=2).

## Build results

| Project | Result |
|---|---|
| Rock/Rock.csproj | 20 warnings, 0 errors, 18.72s |
| Rock.Oidc | 31 warnings, 0 errors, 2.30s |
| Rock.Rest | 20 warnings, 0 errors, 4.27s |
| Rock.WebStartup | 21 warnings, 0 errors, 6.75s |
| Rock.Tests | 20 warnings, 0 errors, 3.77s |
| Rock.CloudPrint.Service | 1 warning, 0 errors, 1.77s |

Warnings are NU1902/NU1903 on packages this pull request does not bump (AngleSharp 1.4.0, MessagePack 3.1.4, OpenTelemetry, RestSharp 105.2.3, SixLabors.ImageSharp 2.1.12, and System.Text.Json 8.0.4 on Cloud Print).

## Tests

`after/test-Rock.Tests.txt`:

```
Failed!  - Failed:   252, Passed:  2153, Skipped:     2, Total:  2407, Duration: 1 m 3 s - Rock.Tests.dll (net472)
```

The first attempt failed before any test ran: `Could not find 'mono' host`. After `mono-runtime` and `mono-devel` 6.8.0.105, the run above is the result. There is no before-bump test run on this machine, so these failures are not proven pre-existing. The log's failures are Windows time zone ids, culture-specific numeric filters, `D:\` path translation, and `Rfc2898DeriveBytes` with a null data-encryption key. There is no compile error and no missing type from the bumped packages.

## Vulnerable packages

`dotnet list package --vulnerable` exits 0 while still printing vulnerabilities. `before/vulnerable-Rock_Rock.csproj.txt` and `after/vulnerable-Rock_Rock.csproj.txt` list the same top-level set: AngleSharp 1.4.0, jQuery 1.12.4, MessagePack 3.1.4, OpenTelemetry.Exporter.OpenTelemetryProtocol 1.11.1, RestSharp 105.2.3, SixLabors.ImageSharp 2.1.12, and transitive OpenTelemetry.Api 1.14.0.

## npm audit

Both runs report `25 vulnerabilities (10 moderate, 13 high, 2 critical)`. The after command exited 1. The before capture was wrapped with `|| true`, so the recorded exit on that file is 0; the report text matches.

## First restore (dropped pins still applied)

`after/restore-Rock_Rock.csproj.log` failed. The lines that decided the drops:

```
error NU1605: Warning As Error: Detected package downgrade: Microsoft.IdentityModel.Clients.ActiveDirectory from 3.19.8 to 2.29.0.
 Rock -> MassTransit.AzureServiceBus 5.5.6 -> WindowsAzure.ServiceBus 5.2.0 -> Microsoft.IdentityModel.Clients.ActiveDirectory (>= 3.19.8)
 Rock -> Microsoft.IdentityModel.Clients.ActiveDirectory (>= 2.29.0)
```

`after/restore-Rock.WebStartup_Rock.WebStartup.csproj.log`:

```
error NU1605: Warning As Error: Detected package downgrade: EntityFramework from 6.5.2 to 6.4.4.
 Rock.Migrations -> Rock -> EntityFramework (>= 6.5.2)
 Rock.Migrations -> EntityFramework (>= 6.4.4)
```

The same first restore also reported NU1605 for `System.IO.Pipelines` 10.0.10 to 10.0.0 and `Microsoft.Extensions.FileProviders.Abstractions` 10.0.10 to 10.0.0. Those direct pins were raised to 10.0.10 and kept. `after/restore2-*.log` is the restore after the drops and the companion pins. Rock restored in 201 ms.

AWSSDK.Core 4.1.1.2 nuspec dependency, net472 and netstandard2.0: `System.IO.Hashing` version `11.0.0`. AWSSDK.S3 4.1.3 depends on `AWSSDK.Core` `[4.1.1.1, 5.0.0)`. AWSSDK.S3 4.0.104.12 depends on `AWSSDK.Core` `[4.0.103, 5.0.0)`. PreMailer.Net 2.7.4 depends on AngleSharp `1.7.2` for net461 and netstandard2.0. See `nuspec-deps/`.
