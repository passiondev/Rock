// <copyright>
// Copyright by the Spark Development Network
//
// Licensed under the Rock Community License (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
// http://www.rockrms.com/license
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
// </copyright>

using System;
using System.Data.Entity.Infrastructure;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace Rock.Mailgun
{
    /// <summary>
    /// Static utilities needed to make the mailgun experience more pleasant
    /// </summary>
    public static class MailgunUtilities
    {
        /// <summary>
        /// Default maximum number of attempts when retrying a Mailgun webhook database update after a concurrency conflict.
        /// </summary>
        public const int DefaultConcurrencyRetryAttempts = 3;

        /// <summary>
        /// Default base delay in milliseconds between concurrency retry attempts.
        /// </summary>
        public const int DefaultConcurrencyRetryDelayMilliseconds = 25;

        /// <summary>
        /// Authenticates the mailgun request.
        /// </summary>
        /// <param name="timestamp">The timestamp.</param>
        /// <param name="token">The token.</param>
        /// <param name="signature">The signature.</param>
        /// <param name="apiKey">The Mailgun API key.</param>
        /// <returns></returns>
        public static bool AuthenticateMailgunRequest( int timestamp, string token, string signature, string apiKey )
        {
            var key = timestamp.ToString() + token;
            var result = GenerateNewHMAC( apiKey, key );

            return result.Equals( signature, StringComparison.OrdinalIgnoreCase );
        }

        /// <summary>
        /// Executes a Mailgun webhook persistence operation with bounded retries on <see cref="DbUpdateConcurrencyException"/>.
        /// </summary>
        /// <param name="operation">The operation to execute. Each attempt should create a fresh database context.</param>
        /// <param name="maxAttempts">The maximum number of attempts to execute. Must be at least 1.</param>
        /// <param name="delayMilliseconds">
        /// Base delay in milliseconds before retrying (multiplied by the 1-based failed attempt number).
        /// Pass <c>0</c> to retry immediately without sleeping.
        /// </param>
        /// <param name="sleepAction">Optional sleep delegate used for testing; defaults to <see cref="Thread.Sleep(int)"/>.</param>
        public static void ExecuteWithConcurrencyRetry(
            Action operation,
            int maxAttempts = DefaultConcurrencyRetryAttempts,
            int delayMilliseconds = DefaultConcurrencyRetryDelayMilliseconds,
            Action<int> sleepAction = null )
        {
            if ( operation == null )
            {
                throw new ArgumentNullException( nameof( operation ) );
            }

            if ( maxAttempts < 1 )
            {
                throw new ArgumentOutOfRangeException( nameof( maxAttempts ), "Maximum attempts must be at least 1." );
            }

            if ( delayMilliseconds < 0 )
            {
                throw new ArgumentOutOfRangeException( nameof( delayMilliseconds ), "Delay milliseconds cannot be negative." );
            }

            var sleep = sleepAction ?? Thread.Sleep;

            for ( int attempt = 1; attempt <= maxAttempts; attempt++ )
            {
                try
                {
                    operation();
                    return;
                }
                catch ( DbUpdateConcurrencyException ) when ( attempt < maxAttempts )
                {
                    if ( delayMilliseconds > 0 )
                    {
                        sleep( delayMilliseconds * attempt );
                    }
                }
            }
        }

        /// <summary>
        /// Generates a signature for hash-based message authentication
        /// </summary>
        /// <param name="password">The password.</param>
        /// <param name="challenge">The challenge.</param>
        /// <returns></returns>
        private static string GenerateNewHMAC( string password, string challenge )
        {
            // https://github.com/adimoraret/MailgunWebhooks
            var hmac = new HMACSHA256( Encoding.ASCII.GetBytes( password ) );
            var signature = hmac.ComputeHash( Encoding.ASCII.GetBytes( challenge ) );
            return BitConverter.ToString( signature ).Replace( "-", "" );
        }
    }
}
