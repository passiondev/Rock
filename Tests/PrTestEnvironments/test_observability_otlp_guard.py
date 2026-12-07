"""Guard against OpenTelemetry OTLP/gRPC startup crashes on .NET Framework 4.7.2.

OpenTelemetry.Exporter.OpenTelemetryProtocol >= 1.12 dropped Grpc.Core and throws
NotSupportedException when OtlpExportProtocol.Grpc is used with the default
HttpClientFactory on .NET Framework. On 2026-12-04, upgrading OTLP to 1.20.1 while
ObservabilityHelper defaulted to OtlpExportProtocol.Grpc crashed Application_Start
and put staging.connect.passion.team into a permanent HTTP 500.
"""

import re
import unittest
import xml.etree.ElementTree as ET

import pipeline_harness as harness


REPO_ROOT = harness.REPO_ROOT
PACKAGES_CONFIG = REPO_ROOT / "RockWeb" / "packages.config"
OBSERVABILITY_HELPER = REPO_ROOT / "Rock" / "Observability" / "ObservabilityHelper.cs"


def _parse_version_tuple(raw: str) -> tuple[int, ...]:
    return tuple(int(part) for part in re.findall(r"\d+", raw)[:3])


class ObservabilityOtlpGuardTests(unittest.TestCase):
    def test_otlp_exporter_1_12_plus_never_defaults_to_grpc_on_netframework(self):
        tree = ET.parse(PACKAGES_CONFIG)
        otlp_ver = None
        for pkg in tree.getroot().findall("package"):
            if pkg.attrib.get("id") == "OpenTelemetry.Exporter.OpenTelemetryProtocol":
                otlp_ver = pkg.attrib.get("version")
                break
        self.assertIsNotNone(otlp_ver, "OpenTelemetry.Exporter.OpenTelemetryProtocol missing")
        if _parse_version_tuple(otlp_ver) < (1, 12, 0):
            return

        src = OBSERVABILITY_HELPER.read_text(encoding="utf-8")
        self.assertNotIn(
            "?? OpenTelemetry.Exporter.OtlpExportProtocol.Grpc",
            src,
            "ObservabilityHelper must not default to OtlpExportProtocol.Grpc on .NET Framework "
            f"with OpenTelemetry.Exporter.OpenTelemetryProtocol {otlp_ver}.",
        )
        self.assertEqual(
            src.count("ResolveExportProtocol("),
            4,  # definition + ConfigureTraceProvider + ConfigureMeterProvider + ConfigureLogExporter
            "All three OTLP configurators must resolve the export protocol via ResolveExportProtocol.",
        )
        self.assertIn("#if NETFRAMEWORK", src)
        self.assertIn("OtlpExportProtocol.HttpProtobuf", src)


if __name__ == "__main__":
    unittest.main()
