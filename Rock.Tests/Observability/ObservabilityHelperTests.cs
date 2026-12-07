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
//
using System;
using System.Diagnostics;

using Microsoft.VisualStudio.TestTools.UnitTesting;

using OpenTelemetry;
using OpenTelemetry.Exporter;
using OpenTelemetry.Metrics;
using OpenTelemetry.Trace;

using Rock.Observability;
using Rock.Tests.Shared;

namespace Rock.Tests.Observability
{
    [TestClass]
    public class ObservabilityHelperTests
    {
        /// <summary>
        /// Verifies that an activity can not have more than 9,999 descendants.
        /// Some analytics databases limit the logic to 10,000 activities in
        /// a single task.
        /// </summary>
        [TestMethod]
        public void RootActivityDoesNotExceedCap()
        {
            using ( var rockAppScope = TestHelper.CreateScopedRockApp() )
            {
                // The listener is removed from the activity source when it is disposed.
                using ( var listener = new ActivityListener() )
                {
                    var childActivityCount = 0;
                    var source = RockActivitySource.ActivitySource;
                    var expectedCount = ObservabilityHelper.SpanCountLimit - 1;

                    listener.ActivityStarted = activity =>
                    {
                        if ( activity.Parent != null )
                        {
                            childActivityCount++;
                        }
                    };
                    listener.ShouldListenTo = src => src == source;
                    listener.SampleUsingParentId = ( ref ActivityCreationOptions<string> _ ) => ActivitySamplingResult.AllData;
                    listener.Sample = ( ref ActivityCreationOptions<ActivityContext> _ ) => ActivitySamplingResult.AllData;

                    ActivitySource.AddActivityListener( listener );
                    var oldTraceLevel = ObservabilityHelper.SetTraceLevel( Enums.Observability.TraceLevel.Full );

                    try
                    {
                        using ( var rootActivity = ObservabilityHelper.StartActivity( "Root Activity" ) )
                        {
                            Assert.IsNotNull( rootActivity, "Root activity was null, configuration failed." );

                            for ( int c = 0; c < 15; c++ )
                            {
                                using ( var childActivity = ObservabilityHelper.StartActivity( $"Child Activity {c}" ) )
                                {
                                    for ( int gc = 0; gc < 1_000; gc++ )
                                    {
                                        using ( var grandChildActivity = ObservabilityHelper.StartActivity( $"Grand Child Activity {c}.{gc}" ) )
                                        {
                                        }
                                    }
                                }
                            }

                            Assert.AreEqual( expectedCount, childActivityCount, "Incorrect child activity count." );
                            Assert.AreEqual( 15_015, rootActivity.GetTagItem( "rock.descendant_count" ), "Incorrect descendant count." );
                        }
                    }
                    finally
                    {
                        ObservabilityHelper.SetTraceLevel( oldTraceLevel );
                    }
                }
            }
        }

        /// <summary>
        /// Verifies that OTLP exporter configuration resolves to <see cref="OtlpExportProtocol.HttpProtobuf"/>
        /// on .NET Framework (including when settings are unset or still set to Grpc) and builds
        /// trace, metric, and log exporters without throwing <see cref="NotSupportedException"/>.
        /// </summary>
        [TestMethod]
        public void ResolveExportProtocolReturnsSupportedProtocolAndBuildsExporters()
        {
            Assert.AreEqual( OtlpExportProtocol.HttpProtobuf, ObservabilityHelper.ResolveExportProtocol( null ) );
            Assert.AreEqual( OtlpExportProtocol.HttpProtobuf, ObservabilityHelper.ResolveExportProtocol( string.Empty ) );
            Assert.AreEqual( OtlpExportProtocol.HttpProtobuf, ObservabilityHelper.ResolveExportProtocol( "Grpc" ) );
            Assert.AreEqual( OtlpExportProtocol.HttpProtobuf, ObservabilityHelper.ResolveExportProtocol( "HttpProtobuf" ) );

            var protocol = ObservabilityHelper.ResolveExportProtocol( "Grpc" );
            var endpoint = new Uri( "https://example.invalid/v1/traces" );

            using ( var tracer = Sdk.CreateTracerProviderBuilder()
                .AddOtlpExporter( o =>
                {
                    o.Endpoint = endpoint;
                    o.Protocol = protocol;
                } )
                .Build() )
            {
                Assert.IsNotNull( tracer );
            }

            using ( var meter = Sdk.CreateMeterProviderBuilder()
                .AddOtlpExporter( o =>
                {
                    o.Endpoint = new Uri( "https://example.invalid/v1/metrics" );
                    o.Protocol = protocol;
                } )
                .Build() )
            {
                Assert.IsNotNull( meter );
            }

            using ( var logExporter = new OtlpLogExporter( new OtlpExporterOptions
            {
                Endpoint = new Uri( "https://example.invalid/v1/logs" ),
                Protocol = protocol
            } ) )
            {
                Assert.IsNotNull( logExporter );
            }
        }
    }
}
