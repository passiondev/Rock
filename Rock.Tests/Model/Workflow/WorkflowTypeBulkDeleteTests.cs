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
using System.Collections.Generic;
using System.Linq;

using Microsoft.VisualStudio.TestTools.UnitTesting;

using Rock.Model;
using Rock.Tests.Shared.TestFramework;

namespace Rock.Tests.Model.Workflow
{
    [TestClass]
    public class WorkflowTypeBulkDeleteTests
    {
        private sealed class FakeWorkflowActionService : WorkflowActionService
        {
            private readonly Queue<int> _batchResults;

            public List<(string Sql, object[] Parameters)> ExecutedCommands { get; } = new List<(string Sql, object[] Parameters)>();

            public FakeWorkflowActionService( params int[] batchResults )
                : base( MockDatabaseHelper.CreateRockContextMock().Object )
            {
                _batchResults = new Queue<int>( batchResults );
            }

            protected override int ExecuteSqlCommand( string sql, params object[] parameters )
            {
                ExecutedCommands.Add( (sql, parameters) );
                return _batchResults.Count > 0 ? _batchResults.Dequeue() : 0;
            }
        }

        private sealed class FakeWorkflowActivityService : WorkflowActivityService
        {
            private readonly Queue<int> _batchResults;

            public List<(string Sql, object[] Parameters)> ExecutedCommands { get; } = new List<(string Sql, object[] Parameters)>();

            public FakeWorkflowActivityService( params int[] batchResults )
                : base( MockDatabaseHelper.CreateRockContextMock().Object )
            {
                _batchResults = new Queue<int>( batchResults );
            }

            protected override int ExecuteSqlCommand( string sql, params object[] parameters )
            {
                ExecutedCommands.Add( (sql, parameters) );
                return _batchResults.Count > 0 ? _batchResults.Dequeue() : 0;
            }
        }

        [TestMethod]
        public void DeleteByActionTypeId_BatchesUntilPartialBatchAndReturnsTotalDeleted()
        {
            var service = new FakeWorkflowActionService( 1500, 1500, 427 );

            var deleted = service.DeleteByActionTypeId( 12811, 1500 );

            Assert.AreEqual( 3427, deleted );
            Assert.AreEqual( 3, service.ExecutedCommands.Count );
            foreach ( var cmd in service.ExecutedCommands )
            {
                StringAssert.Contains( cmd.Sql, "DELETE TOP (@p1)" );
                StringAssert.Contains( cmd.Sql, "FROM [WorkflowAction]" );
                StringAssert.Contains( cmd.Sql, "WHERE [ActionTypeId] = @p0" );
                Assert.AreEqual( 12811, cmd.Parameters[0] );
                Assert.AreEqual( 1500, cmd.Parameters[1] );
            }
        }

        [TestMethod]
        public void DeleteByActionTypeId_WhenZeroRowsExist_ExecutesSingleQuery()
        {
            var service = new FakeWorkflowActionService( 0 );

            var deleted = service.DeleteByActionTypeId( 99 );

            Assert.AreEqual( 0, deleted );
            Assert.AreEqual( 1, service.ExecutedCommands.Count );
            Assert.AreEqual( WorkflowActionService.DefaultBulkDeleteBatchSize, service.ExecutedCommands[0].Parameters[1] );
        }

        [TestMethod]
        public void DeleteByActionTypeId_NonPositiveBatchSize_ThrowsArgumentOutOfRangeException()
        {
            var service = new FakeWorkflowActionService();

            Assert.ThrowsExactly<ArgumentOutOfRangeException>( () => service.DeleteByActionTypeId( 1, 0 ) );
            Assert.ThrowsExactly<ArgumentOutOfRangeException>( () => service.DeleteByActionTypeId( 1, -10 ) );
        }

        [TestMethod]
        public void DeleteByActivityTypeId_DeletesChildActionsClearsSelfReferencesThenDeletesActivities()
        {
            // Step 1 (child actions): 2 batches (1500, 200)
            // Step 2 (clear ActivatedByActivityId): 1 batch (35)
            // Step 3 (activities): 2 batches (1500, 310) -> total 1810 activities deleted
            var service = new FakeWorkflowActivityService( 1500, 200, 35, 1500, 310 );

            var deleted = service.DeleteByActivityTypeId( 1693, 1500 );

            Assert.AreEqual( 1810, deleted );
            Assert.AreEqual( 5, service.ExecutedCommands.Count );

            // First two commands delete child WorkflowAction rows
            StringAssert.Contains( service.ExecutedCommands[0].Sql, "DELETE TOP (@p1) wa" );
            StringAssert.Contains( service.ExecutedCommands[0].Sql, "FROM [WorkflowAction] wa" );
            StringAssert.Contains( service.ExecutedCommands[1].Sql, "FROM [WorkflowAction] wa" );

            // Third command clears ActivatedByActivityId self-references
            StringAssert.Contains( service.ExecutedCommands[2].Sql, "UPDATE TOP (@p1) child" );
            StringAssert.Contains( service.ExecutedCommands[2].Sql, "SET child.[ActivatedByActivityId] = NULL" );

            // Final two commands delete WorkflowActivity rows
            StringAssert.Contains( service.ExecutedCommands[3].Sql, "FROM [WorkflowActivity]" );
            StringAssert.Contains( service.ExecutedCommands[3].Sql, "WHERE [ActivityTypeId] = @p0" );
            StringAssert.Contains( service.ExecutedCommands[4].Sql, "WHERE [ActivityTypeId] = @p0" );

            Assert.IsTrue( service.ExecutedCommands.All( c => ( int ) c.Parameters[0] == 1693 && ( int ) c.Parameters[1] == 1500 ) );
        }

        [TestMethod]
        public void DeleteByActivityTypeId_NonPositiveBatchSize_ThrowsArgumentOutOfRangeException()
        {
            var service = new FakeWorkflowActivityService();

            Assert.ThrowsExactly<ArgumentOutOfRangeException>( () => service.DeleteByActivityTypeId( 1, 0 ) );
            Assert.ThrowsExactly<ArgumentOutOfRangeException>( () => service.DeleteByActivityTypeId( 1, -5 ) );
        }
    }
}
