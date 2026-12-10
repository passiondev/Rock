"""Guard Twilio delivery failure error capture and sender visibility.

Previously, `RockWeb/App_Code/TwilioDefaultResponseAsync.cs`:
1. Only handled `SmsStatus == "undelivered"` (dropping `failed` callbacks and
   ignoring `MessageStatus` when `SmsStatus` was absent).
2. Discarded Twilio's `ErrorCode` and `ErrorMessage` form parameters, writing
   only `"Message failure notified from Twilio on <timestamp>"` to
   `CommunicationRecipient.StatusNote` and emitting no warning log.
3. Left `CommunicationDetail`'s Recipient Log hiding `statusNote` only inside
   a tooltip on the Last Activity timestamp.

These structural guards ensure Twilio delivery error codes remain captured,
logged without PII for developer triage, and surfaced directly to senders.
"""

import re
import unittest

import pipeline_harness as harness


TWILIO_TRANSPORT = harness.REPO_ROOT / "Rock" / "Communication" / "Transport" / "Twilio.cs"
TWILIO_WEBHOOK_BASE = harness.REPO_ROOT / "RockWeb" / "App_Code" / "TwilioDefaultResponseAsync.cs"
RECIPIENT_DETAILS_OBS = (
    harness.REPO_ROOT
    / "Rock.JavaScript.Obsidian.Blocks"
    / "src"
    / "Communication"
    / "CommunicationDetail"
    / "recipientDetails.partial.obs"
)
SMS_SEGMENT_CALCULATOR = (
    harness.REPO_ROOT
    / "Rock.JavaScript.Obsidian.Blocks"
    / "src"
    / "Communication"
    / "CommunicationEntryWizard"
    / "smsSegmentCalculator.partial.ts"
)
SMS_COST_ESTIMATE_OBS = (
    harness.REPO_ROOT
    / "Rock.JavaScript.Obsidian.Blocks"
    / "src"
    / "Communication"
    / "CommunicationEntryWizard"
    / "smsCostEstimate.partial.obs"
)


class TwilioDeliveryErrorVisibilityGuardTests(harness.HarnessAssertions, unittest.TestCase):
    def test_webhook_reads_twilio_error_code_and_error_message(self):
        code = harness.strip_csharp_comments(TWILIO_WEBHOOK_BASE.read_text(encoding="utf-8"))
        self.assertIn('request.Form["ErrorCode"]', code)
        self.assertIn('request.Form["ErrorMessage"]', code)
        self.assertIn('request.Form["MessageStatus"]', code)
        self.assertIn("IsDeliveryFailureStatus(", code)
        self.assertIn("FormatDeliveryFailureStatusNote(", code)

    def test_webhook_logs_structured_warning_without_pii_on_delivery_failure(self):
        code = harness.strip_csharp_comments(TWILIO_WEBHOOK_BASE.read_text(encoding="utf-8"))
        m = re.search(
            r"private\s+void\s+MessageUndelivered\s*\([^)]*\)\s*\{(?P<body>.*?)^\s*private\s+void\s+MessageReceived",
            code,
            re.DOTALL | re.MULTILINE,
        )
        self.assertIsNotNone(m, "Could not locate MessageUndelivered in TwilioDefaultResponseAsync.cs")
        body = m.group("body")

        self.assertIn("_logger.LogWarning(", body)
        self.assertIn("ErrorCode={ErrorCode}", body)
        self.assertIn("MessageSid={MessageSid}", body)
        # Never log phone numbers or message body in warning triage logs.
        for pii_field in ('request.Form["To"]', 'request.Form["From"]', 'request.Form["Body"]'):
            self.assertNotIn(pii_field, body, f"MessageUndelivered must not log PII field {pii_field}")

    def test_twilio_transport_handles_both_undelivered_and_failed_and_formats_api_errors(self):
        code = harness.strip_csharp_comments(TWILIO_TRANSPORT.read_text(encoding="utf-8"))
        self.assertIn("IsDeliveryFailureStatus(", code)
        self.assertIn('"undelivered"', code)
        self.assertIn('"failed"', code)
        self.assertIn("FormatDeliveryFailureStatusNote(", code)
        self.assertIn("FormatApiExceptionStatusNote(", code)
        # Key carrier error codes must remain mapped to sender-friendly descriptions.
        for error_code in ("30007", "30019", "30034"):
            self.assertIn(error_code, code, f"Expected Twilio error code {error_code} to be mapped")

    def test_communication_detail_surfaces_status_note_column_and_delivered_tooltip(self):
        obs = RECIPIENT_DETAILS_OBS.read_text(encoding="utf-8")
        self.assertIn('field="statusNote"', obs)
        self.assertIn(':tooltip="getDeliveredTooltip"', obs)
        self.assertIn("hasStatusNotes", obs)

    def test_sms_editor_warns_when_message_exceeds_carrier_segment_limit(self):
        calc = SMS_SEGMENT_CALCULATOR.read_text(encoding="utf-8")
        obs = SMS_COST_ESTIMATE_OBS.read_text(encoding="utf-8")
        self.assertIn("carrierDeliveryRiskSegmentLimit = 10", calc)
        self.assertIn("hasCarrierDeliveryRisk", calc)
        self.assertIn("AlertType.Danger", obs)
        self.assertIn("carrierDeliveryRiskText", obs)


if __name__ == "__main__":
    unittest.main()
