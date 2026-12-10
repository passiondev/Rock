"""Guard against regressions of three high-volume production ExceptionLog noise sources.

1. `/trace.axd` scanner probes (~20x/day): `RockWeb/web.config` must block `trace.axd`
   via IIS `<hiddenSegments>` and remove `TraceHandler-Integrated-4.0` /
   `TraceHandler-Integrated` so probes get HTTP 404 before `TraceHandler.ProcessRequest`
   throws into `ExceptionLog`.
2. `/default.aspx` direct bot probes (`PTP-20053`): `RockWeb/default.aspx` must check
   `RockRouteHandler.HasConfiguredRoutes(RouteTable.Routes)` and redirect cleanly to
   `"~/"` with `endResponse: false` + `CompleteRequest()` when routing is configured,
   while preserving the startup diagnostic exception (`RockExceptionCode = "66"`) when
   `RouteTable.Routes` is empty.
3. `/webhooks/Mailgun.ashx` concurrency conflicts (`PTP-20053`): concurrent Mailgun
   callbacks (e.g. `delivered` + `opened`) for the same `CommunicationRecipient` must
   retry bounded `DbUpdateConcurrencyException` conflicts with a fresh `RockContext`
   via `MailgunUtilities.ExecuteWithConcurrencyRetry`.
"""

import re
import unittest
import xml.etree.ElementTree as ET

import pipeline_harness as harness


WEB_CONFIG = harness.REPO_ROOT / "RockWeb" / "web.config"
DEFAULT_ASPX = harness.REPO_ROOT / "RockWeb" / "Default.aspx"
ROCK_ROUTE_HANDLER = harness.REPO_ROOT / "Rock" / "Web" / "RockRouteHandler.cs"
MAILGUN_UTILITIES = harness.REPO_ROOT / "Rock.Mailgun" / "MailgunUtilities.cs"
MAILGUN_WEBHOOK = harness.REPO_ROOT / "RockWeb" / "App_Code" / "Mailgun.ashx.cs"


class ProdExceptionNoiseGuardTests(harness.HarnessAssertions, unittest.TestCase):
    def test_web_config_blocks_trace_axd_in_hidden_segments_and_handlers(self):
        root = ET.fromstring(WEB_CONFIG.read_text(encoding="utf-8"))

        hidden_segments = {
            elem.attrib.get("segment", "").lower()
            for elem in root.findall("./system.webServer/security/requestFiltering/hiddenSegments/add")
        }
        self.assertIn(
            "trace.axd",
            hidden_segments,
            "RockWeb/web.config must block trace.axd under <hiddenSegments> to prevent TraceHandler exceptions",
        )

        removed_handlers = {
            elem.attrib.get("name", "")
            for elem in root.findall("./system.webServer/handlers/remove")
        }
        for handler_name in ("TraceHandler-Integrated-4.0", "TraceHandler-Integrated"):
            self.assertIn(
                handler_name,
                removed_handlers,
                f"RockWeb/web.config must remove {handler_name} under <handlers>",
            )

    def test_default_aspx_redirects_when_routes_are_configured_and_preserves_startup_error(self):
        code = harness.strip_csharp_comments(DEFAULT_ASPX.read_text(encoding="utf-8"))

        self.assertIn("RockRouteHandler.HasConfiguredRoutes( RouteTable.Routes )", code)
        self.assertIn('Response.Redirect( "~/", endResponse: false )', code)
        self.assertIn("CompleteRequest()", code)
        # Preserve the genuine startup-failure diagnostic when routing is empty.
        self.assertIn('Context.Session["RockExceptionCode"] = "66"', code)
        self.assertIn("URL routing has not been configured correctly.", code)

        redirect_pos = code.index("RockRouteHandler.HasConfiguredRoutes(")
        throw_pos = code.index("throw new Exception(")
        self.assertLess(
            redirect_pos,
            throw_pos,
            "default.aspx must check HasConfiguredRoutes and redirect before throwing the startup exception",
        )

    def test_rock_route_handler_exposes_thread_safe_has_configured_routes(self):
        code = harness.strip_csharp_comments(ROCK_ROUTE_HANDLER.read_text(encoding="utf-8"))
        m = re.search(
            r"public\s+static\s+bool\s+HasConfiguredRoutes\s*\(\s*RouteCollection\s+routes\s*\)\s*\{(?P<body>.*?)\n\s{8}\}",
            code,
            re.DOTALL,
        )
        self.assertIsNotNone(m, "Could not locate HasConfiguredRoutes(RouteCollection) in RockRouteHandler.cs")
        body = m.group("body")

        self.assertIn("routes.GetReadLock()", body)
        self.assertIn("routes.Count > 0", body)

    def test_mailgun_utilities_provides_bounded_concurrency_retry(self):
        code = harness.strip_csharp_comments(MAILGUN_UTILITIES.read_text(encoding="utf-8"))

        self.assertIn("DefaultConcurrencyRetryAttempts = 3", code)
        self.assertIn("ExecuteWithConcurrencyRetry(", code)
        self.assertIn("catch ( DbUpdateConcurrencyException ) when ( attempt < maxAttempts )", code)

    def test_mailgun_webhook_retries_process_for_recipient_with_fresh_rock_context(self):
        code = harness.strip_csharp_comments(MAILGUN_WEBHOOK.read_text(encoding="utf-8"))
        m = re.search(
            r"private\s+void\s+ProcessForRecipient\s*\(\s*Guid\?\s+communicationRecipientGuid\s*\)\s*\{(?P<body>.*?)\n\s{4}\}",
            code,
            re.DOTALL,
        )
        self.assertIsNotNone(m, "Could not locate ProcessForRecipient(Guid?) in Mailgun.ashx.cs")
        body = m.group("body")

        self.assertIn("ExecuteWithConcurrencyRetry(", body)
        self.assertIn("using ( var recipientContext = new Rock.Data.RockContext() )", body)
        self.assertIn("ProcessForRecipientAttempt(", body)
        # Retried delivered events must not downgrade an already-Opened recipient.
        self.assertIn("communicationRecipient.Status != CommunicationRecipientStatus.Opened", code)


if __name__ == "__main__":
    unittest.main()
