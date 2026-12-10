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
using System.Data.SqlTypes;
using System.Linq;

using Microsoft.VisualStudio.TestTools.UnitTesting;

using Rock.Jobs;
using Rock.Model;
using WorkflowModel = Rock.Model.Workflow;

namespace Rock.Tests.Jobs
{
    [TestClass]
    public class RockCleanupWorkflowTests
    {
        [TestMethod]
        public void GetExpiredDeletableWorkflowIdsQuery_AppliesRetentionBoundaryNullAndDependencyRules()
        {
            var cutoff = new DateTime( 2026, 6, 1, 0, 0, 0 );

            var workflows = new List<WorkflowModel>
            {
                // Eligible: completed & modified strictly before cutoff, no blockers
                new WorkflowModel { Id = 10, WorkflowTypeId = 538, CompletedDateTime = cutoff.AddDays( -10 ), ModifiedDateTime = cutoff.AddDays( -10 ) },

                // Ineligible: different WorkflowTypeId
                new WorkflowModel { Id = 11, WorkflowTypeId = 999, CompletedDateTime = cutoff.AddDays( -10 ), ModifiedDateTime = cutoff.AddDays( -10 ) },

                // Ineligible: not completed
                new WorkflowModel { Id = 12, WorkflowTypeId = 538, CompletedDateTime = null, ModifiedDateTime = cutoff.AddDays( -10 ) },

                // Ineligible: modified on/after cutoff (exact boundary == cutoff must NOT delete)
                new WorkflowModel { Id = 13, WorkflowTypeId = 538, CompletedDateTime = cutoff.AddDays( -10 ), ModifiedDateTime = cutoff },

                // Ineligible: ModifiedDateTime is null
                new WorkflowModel { Id = 14, WorkflowTypeId = 538, CompletedDateTime = cutoff.AddDays( -10 ), ModifiedDateTime = null },

                // Ineligible: referenced by GroupMemberRequirement.DoesNotMeetWorkflowId
                new WorkflowModel { Id = 15, WorkflowTypeId = 538, CompletedDateTime = cutoff.AddDays( -10 ), ModifiedDateTime = cutoff.AddDays( -10 ) },

                // Ineligible: referenced by GroupMemberRequirement.WarningWorkflowId
                new WorkflowModel { Id = 16, WorkflowTypeId = 538, CompletedDateTime = cutoff.AddDays( -10 ), ModifiedDateTime = cutoff.AddDays( -10 ) },

                // Eligible (SK: 01-08-2025): linked to ConnectionRequestWorkflow, CompletedDateTime < cutoff
                new WorkflowModel { Id = 17, WorkflowTypeId = 538, CompletedDateTime = cutoff.AddDays( -5 ), ModifiedDateTime = cutoff.AddDays( -5 ) },

                // Ineligible (SK: 01-08-2025): linked to ConnectionRequestWorkflow, CompletedDateTime == cutoff
                new WorkflowModel { Id = 18, WorkflowTypeId = 538, CompletedDateTime = cutoff, ModifiedDateTime = cutoff.AddDays( -5 ) },

                // Eligible: CompletedDateTime >= cutoff, NOT linked to ConnectionRequestWorkflow, ModifiedDateTime < cutoff
                new WorkflowModel { Id = 19, WorkflowTypeId = 538, CompletedDateTime = cutoff.AddDays( 1 ), ModifiedDateTime = cutoff.AddDays( -5 ) },

                // Eligible: second expired workflow for keyset pagination check
                new WorkflowModel { Id = 20, WorkflowTypeId = 538, CompletedDateTime = cutoff.AddDays( -30 ), ModifiedDateTime = cutoff.AddDays( -30 ) },
            }.AsQueryable();

            var connectionRequestWorkflows = new List<ConnectionRequestWorkflow>
            {
                new ConnectionRequestWorkflow { Id = 1, WorkflowId = 17 },
                new ConnectionRequestWorkflow { Id = 2, WorkflowId = 18 },
            }.AsQueryable();

            var groupMemberRequirements = new List<GroupMemberRequirement>
            {
                new GroupMemberRequirement { Id = 1, DoesNotMeetWorkflowId = 15 },
                new GroupMemberRequirement { Id = 2, WarningWorkflowId = 16 },
            }.AsQueryable();

            var allEligibleIds = WorkflowService.GetExpiredDeletableWorkflowIdsQuery(
                    workflows,
                    connectionRequestWorkflows,
                    groupMemberRequirements,
                    workflowTypeId: 538,
                    retentionCutoff: cutoff,
                    lastWorkflowId: 0 )
                .ToList();

            CollectionAssert.AreEqual( new[] { 10, 17, 19, 20 }, allEligibleIds );

            // Keyset pagination resumes strictly after lastWorkflowId
            var pagedIds = WorkflowService.GetExpiredDeletableWorkflowIdsQuery(
                    workflows,
                    connectionRequestWorkflows,
                    groupMemberRequirements,
                    workflowTypeId: 538,
                    retentionCutoff: cutoff,
                    lastWorkflowId: 17 )
                .ToList();

            CollectionAssert.AreEqual( new[] { 19, 20 }, pagedIds );
        }

        [TestMethod]
        public void TryGetSqlRetentionCutoff_RejectsNegativeAndSqlDateTimeOverflowValues()
        {
            var now = new DateTime( 2026, 12, 10, 1, 0, 0 );

            Assert.IsFalse( WorkflowService.TryGetSqlRetentionCutoff( now, -1, out _ ) );
            Assert.IsFalse( WorkflowService.TryGetSqlRetentionCutoff( now, 100055, out _ ) );
            Assert.IsFalse( WorkflowService.TryGetSqlRetentionCutoff( now, 365000, out _ ) );
            Assert.IsFalse( WorkflowService.TryGetSqlRetentionCutoff( now, int.MaxValue, out _ ) );

            Assert.IsTrue( WorkflowService.TryGetSqlRetentionCutoff( now, 0, out var zeroCutoff ) );
            Assert.AreEqual( now, zeroCutoff );

            Assert.IsTrue( WorkflowService.TryGetSqlRetentionCutoff( now, 180, out var cutoff180 ) );
            Assert.AreEqual( now.AddDays( -180 ), cutoff180 );
            Assert.IsTrue( cutoff180 >= SqlDateTime.MinValue.Value );
        }

        [TestMethod]
        public void NormalizeWorkflowDeleteBatchSize_ClampsZeroNegativeAndOversizedValues()
        {
            Assert.AreEqual( RockCleanup.MaxWorkflowDeleteBatchSize, RockCleanup.NormalizeWorkflowDeleteBatchSize( 0 ) );
            Assert.AreEqual( RockCleanup.MaxWorkflowDeleteBatchSize, RockCleanup.NormalizeWorkflowDeleteBatchSize( -50 ) );
            Assert.AreEqual( 1, RockCleanup.NormalizeWorkflowDeleteBatchSize( 1 ) );
            Assert.AreEqual( 100, RockCleanup.NormalizeWorkflowDeleteBatchSize( 100 ) );
            Assert.AreEqual( RockCleanup.MaxWorkflowDeleteBatchSize, RockCleanup.NormalizeWorkflowDeleteBatchSize( 1000 ) );
            Assert.AreEqual( RockCleanup.MaxWorkflowDeleteBatchSize, RockCleanup.NormalizeWorkflowDeleteBatchSize( 10000 ) );
        }

        [TestMethod]
        public void ExecuteRoundRobinWorkflowCleanup_PreventsLowIdTypeFromStarvingHigherIdTypesUnderCap()
        {
            var byType = new Dictionary<int, List<int>>
            {
                [18] = Enumerable.Range( 1, 20 ).ToList(),
                [538] = Enumerable.Range( 101, 20 ).ToList(),
            };
            var deletedByType = new Dictionary<int, int> { [18] = 0, [538] = 0 };

            var totalDeleted = RockCleanup.ExecuteRoundRobinWorkflowCleanup(
                new[] { 18, 538 },
                batchSize: 4,
                maxDeleteLimit: 10,
                fetchBatchIds: ( wtId, lastId, take ) => byType[wtId].Where( id => id > lastId ).Take( take ).ToList(),
                deleteBatch: ( wtId, ids ) =>
                {
                    deletedByType[wtId] += ids.Count;
                    return ids.Count;
                } );

            Assert.AreEqual( 10, totalDeleted );
            // Round 1: type 18 takes 4 (total 4), type 538 takes 4 (total 8); Round 2: type 18 takes 2 (cap 10).
            Assert.AreEqual( 6, deletedByType[18] );
            Assert.AreEqual( 4, deletedByType[538] );
        }
    }
}
