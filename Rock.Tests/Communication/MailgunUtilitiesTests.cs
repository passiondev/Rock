using System;
using System.Collections.Generic;
using System.Data.Entity.Infrastructure;

using Microsoft.VisualStudio.TestTools.UnitTesting;

using Rock.Mailgun;

namespace Rock.Tests.Communication
{
    [TestClass]
    public class MailgunUtilitiesTests
    {
        [TestMethod]
        public void ExecuteWithConcurrencyRetry_SucceedsFirstAttempt_DoesNotRetryOrSleep()
        {
            var attempts = 0;
            var delays = new List<int>();

            MailgunUtilities.ExecuteWithConcurrencyRetry(
                () => attempts++,
                maxAttempts: 3,
                delayMilliseconds: 25,
                sleepAction: delays.Add );

            Assert.AreEqual( 1, attempts );
            Assert.IsEmpty( delays );
        }

        [TestMethod]
        public void ExecuteWithConcurrencyRetry_TransientConcurrencyConflicts_RetriesWithLinearBackoffAndSucceeds()
        {
            var attempts = 0;
            var delays = new List<int>();

            MailgunUtilities.ExecuteWithConcurrencyRetry(
                () =>
                {
                    attempts++;
                    if ( attempts < 3 )
                    {
                        throw new DbUpdateConcurrencyException( "Simulated concurrent webhook update." );
                    }
                },
                maxAttempts: 3,
                delayMilliseconds: 25,
                sleepAction: delays.Add );

            Assert.AreEqual( 3, attempts );
            CollectionAssert.AreEqual( new[] { 25, 50 }, delays );
        }

        [TestMethod]
        public void ExecuteWithConcurrencyRetry_ExhaustedAttempts_RethrowsDbUpdateConcurrencyException()
        {
            var attempts = 0;
            var delays = new List<int>();

            Assert.ThrowsExactly<DbUpdateConcurrencyException>( () =>
            {
                MailgunUtilities.ExecuteWithConcurrencyRetry(
                    () =>
                    {
                        attempts++;
                        throw new DbUpdateConcurrencyException( "Persistent conflict." );
                    },
                    maxAttempts: 3,
                    delayMilliseconds: 10,
                    sleepAction: delays.Add );
            } );

            Assert.AreEqual( 3, attempts );
            CollectionAssert.AreEqual( new[] { 10, 20 }, delays );
        }

        [TestMethod]
        public void ExecuteWithConcurrencyRetry_NonConcurrencyException_PropagatesWithoutRetry()
        {
            var attempts = 0;
            var delays = new List<int>();

            Assert.ThrowsExactly<InvalidOperationException>( () =>
            {
                MailgunUtilities.ExecuteWithConcurrencyRetry(
                    () =>
                    {
                        attempts++;
                        throw new InvalidOperationException( "Non-concurrency failure." );
                    },
                    maxAttempts: 3,
                    delayMilliseconds: 25,
                    sleepAction: delays.Add );
            } );

            Assert.AreEqual( 1, attempts );
            Assert.IsEmpty( delays );
        }

        [TestMethod]
        public void ExecuteWithConcurrencyRetry_ZeroDelay_RetriesWithoutSleeping()
        {
            var attempts = 0;
            var sleepCalled = false;

            MailgunUtilities.ExecuteWithConcurrencyRetry(
                () =>
                {
                    attempts++;
                    if ( attempts == 1 )
                    {
                        throw new DbUpdateConcurrencyException( "Transient conflict." );
                    }
                },
                maxAttempts: 2,
                delayMilliseconds: 0,
                sleepAction: _ => sleepCalled = true );

            Assert.AreEqual( 2, attempts );
            Assert.IsFalse( sleepCalled );
        }

        [TestMethod]
        public void ExecuteWithConcurrencyRetry_InvalidArguments_Throws()
        {
            Assert.ThrowsExactly<ArgumentNullException>( () =>
                MailgunUtilities.ExecuteWithConcurrencyRetry( null ) );

            Assert.ThrowsExactly<ArgumentOutOfRangeException>( () =>
                MailgunUtilities.ExecuteWithConcurrencyRetry( () => { }, maxAttempts: 0 ) );

            Assert.ThrowsExactly<ArgumentOutOfRangeException>( () =>
                MailgunUtilities.ExecuteWithConcurrencyRetry( () => { }, delayMilliseconds: -1 ) );
        }
    }
}
