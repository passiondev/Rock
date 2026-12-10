using System;

using Microsoft.VisualStudio.TestTools.UnitTesting;

using TwilioTransport = Rock.Communication.Transport.Twilio;

namespace Rock.Tests.Communication
{
    [TestClass]
    public class TwilioDeliveryErrorTests
    {
        [TestMethod]
        [DataRow( "undelivered", true )]
        [DataRow( "Undelivered", true )]
        [DataRow( "failed", true )]
        [DataRow( "FAILED", true )]
        [DataRow( " failed ", true )]
        [DataRow( "delivered", false )]
        [DataRow( "received", false )]
        [DataRow( "sent", false )]
        [DataRow( "", false )]
        [DataRow( null, false )]
        public void IsDeliveryFailureStatus_RecognizesUndeliveredAndFailedOnly( string status, bool expected )
        {
            Assert.AreEqual( expected, TwilioTransport.IsDeliveryFailureStatus( status ) );
        }

        [TestMethod]
        public void FormatDeliveryFailureStatusNote_KnownCarrierSizeLimitCode_IncludesCodeAndFriendlyGuidance()
        {
            var timestamp = new DateTime( 2026, 12, 10, 12, 4, 5 );

            var note = TwilioTransport.FormatDeliveryFailureStatusNote( "30019", null, timestamp );

            Assert.StartsWith( "Twilio Error 30019: ", note, StringComparison.Ordinal );
            Assert.Contains( "carrier size/segment limit", note );
            Assert.Contains( "emojis", note );
            Assert.Contains( timestamp.ToString(), note );
        }

        [TestMethod]
        public void FormatDeliveryFailureStatusNote_KnownCarrierFilterCode_IncludesCodeAndFriendlyDescription()
        {
            var timestamp = new DateTime( 2026, 12, 10, 12, 4, 5 );

            var note = TwilioTransport.FormatDeliveryFailureStatusNote( "30007", "Carrier violation", timestamp );

            Assert.StartsWith( "Twilio Error 30007: ", note, StringComparison.Ordinal );
            Assert.Contains( "Blocked by carrier spam or content filter", note );
            Assert.Contains( timestamp.ToString(), note );
        }

        [TestMethod]
        public void FormatDeliveryFailureStatusNote_UnknownCodeWithMessage_PreservesBothAndSanitizesControlChars()
        {
            var timestamp = new DateTime( 2026, 12, 10, 12, 4, 5 );

            var note = TwilioTransport.FormatDeliveryFailureStatusNote( " 30099 ", "Custom\r\n\tcarrier   rejection", timestamp );

            Assert.AreEqual( $"Twilio Error 30099: Custom carrier rejection (notified {timestamp})", note );
        }

        [TestMethod]
        public void FormatDeliveryFailureStatusNote_UnknownCodeWithoutMessage_PreservesCode()
        {
            var timestamp = new DateTime( 2026, 12, 10, 12, 4, 5 );

            var note = TwilioTransport.FormatDeliveryFailureStatusNote( "30099", "", timestamp );

            Assert.AreEqual( $"Twilio Error 30099 (notified {timestamp})", note );
        }

        [TestMethod]
        public void FormatDeliveryFailureStatusNote_MessageWithoutCode_PreservesMessage()
        {
            var timestamp = new DateTime( 2026, 12, 10, 12, 4, 5 );

            var note = TwilioTransport.FormatDeliveryFailureStatusNote( null, "Temporary gateway failure", timestamp );

            Assert.AreEqual( $"Twilio delivery failure: Temporary gateway failure (notified {timestamp})", note );
        }

        [TestMethod]
        public void FormatDeliveryFailureStatusNote_OverlongRawErrorMessage_TruncatesCleanly()
        {
            var timestamp = new DateTime( 2026, 12, 10, 12, 4, 5 );
            var longMessage = new string( 'A', 500 );

            var note = TwilioTransport.FormatDeliveryFailureStatusNote( "30099", longMessage, timestamp );

            Assert.Contains( "...", note );
            Assert.IsLessThan( 300, note.Length, note );
        }

        [TestMethod]
        public void FormatDeliveryFailureStatusNote_NoCodeOrMessage_FallsBackToLegacyNote()
        {
            var timestamp = new DateTime( 2026, 12, 10, 12, 4, 5 );

            var note = TwilioTransport.FormatDeliveryFailureStatusNote( null, "   ", timestamp );

            Assert.AreEqual( "Message failure notified from Twilio on " + timestamp, note );
        }

        [TestMethod]
        public void FormatApiExceptionStatusNote_IncludesNumericErrorCodeWhenPresent()
        {
            Assert.AreEqual(
                "Twilio Error 21211: Invalid 'To' Phone Number",
                TwilioTransport.FormatApiExceptionStatusNote( 21211, "Invalid 'To' Phone Number" ) );

            Assert.AreEqual(
                "Twilio Error 30006: Landline or unreachable carrier",
                TwilioTransport.FormatApiExceptionStatusNote( 30006, null ) );

            Assert.AreEqual(
                "Twilio Exception: Unexpected transport failure",
                TwilioTransport.FormatApiExceptionStatusNote( 0, "Unexpected transport failure" ) );
        }
    }
}
