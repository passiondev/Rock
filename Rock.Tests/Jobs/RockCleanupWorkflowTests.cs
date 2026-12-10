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

using Rock.Jobs;
using Rock.Model;

namespace Rock.Tests.Jobs
{
    [TestClass]
    public class RockCleanupWorkflowTests
    {
        [TestMethod]
        public void GetExpiredDeletableWorkflowIdsQuery_AppliesRetentionAndDependencyRulesSetBased()
        {
            var cutoff = new DateTime( 2026, 6, 1, 0, 0, 0 );

            var workflows = new List<Workflow>
            {
                // Eligible: completed & modified before cutoff, no blockers
                new Workflow { Id = 10, WorkflowTypeId = 538, CompletedDateTime = cutoff.AddDays( -10 ), ModifiedDateTime = cutoff.AddDays( -10 ) },

                // Ineligible: different WorkflowTypeId
                new Workflow { Id = 11, WorkflowTypeId = 999, CompletedDateTime = cutoff.AddDays( -10 ), ModifiedDateTime = cutoff.AddDays( -10 ) },

                // Ineligible: not completed
                new Workflow { Id = 12, WorkflowTypeId = 538, CompletedDateTime = null, ModifiedDateTime = cutoff.AddDays( -10 ) },

                // Ineligible: modified on/after cutoff
                new Workflow { Id = 13, WorkflowTypeId = 538, CompletedDateTime = cutoff.AddDays( -10 ), ModifiedDateTime = cutoff.AddDays( 1 ) },

                // Ineligible: referenced by GroupMemberRequirement.DoesNotMeetWorkflowId
                new Workflow { Id = 14, WorkflowTypeId = 538, CompletedDateTime = cutoff.AddDays( -10 ), ModifiedDateTime = cutoff.AddDays( -10 ) },

                // Ineligible: referenced by GroupMemberRequirement.WarningWorkflowId
                new Workflow { Id = 15, WorkflowTypeId = 538, CompletedDateTime = cutoff.AddDays( -10 ), ModifiedDateTime = cutoff.AddDays( -10 ) },

                // Eligible (SK: 01-08-2025): linked to ConnectionRequestWorkflow, CompletedDateTime < cutoff
                new Workflow { Id = 16, WorkflowTypeId = 538, CompletedDateTime = cutoff.AddDays( -5 ), ModifiedDateTime = cutoff.AddDays( -5 ) },

                // Ineligible (SK: 01-08-2025): linked to ConnectionRequestWorkflow, CompletedDateTime >= cutoff
                new Workflow { Id = 17, WorkflowTypeId = 538, CompletedDateTime = cutoff.AddDays( 2 ), ModifiedDateTime = cutoff.AddDays( -5 ) },

                // Eligible: second expired workflow for keyset pagination check
                new Workflow { Id = 20, WorkflowTypeId = 538, CompletedDateTime = cutoff.AddDays( -30 ), ModifiedDateTime = cutoff.AddDays( -30 ) },
            }.AsQueryable();

            var connectionRequestWorkflows = new List<ConnectionRequestWorkflow>
            {
                new ConnectionRequestWorkflow { Id = 1, WorkflowId = 16 },
                new ConnectionRequestWorkflow { Id = 2, WorkflowId = 17 },
            }.AsQueryable();

            var groupMemberRequirements = new List<GroupMemberRequirement>
            {
                new GroupMemberRequirement { Id = 1, DoesNotMeetWorkflowId = 14 },
                new GroupMemberRequirement { Id = 2, WarningWorkflowId = 15 },
            }.AsQueryable();

            var allEligibleIds = RockCleanup.GetExpiredDeletableWorkflowIdsQuery(
                    workflows,
                    connectionRequestWorkflows,
                    groupMemberRequirements,
                    workflowTypeId: 538,
                    retentionCutoff: cutoff,
                    lastWorkflowId: 0 )
                .ToList();

            CollectionAssert.AreEqual( new[] { 10, 16, 20 }, allEligibleIds );

            // Keyset pagination resumes strictly after lastWorkflowId
            var pagedIds = RockCleanup.GetExpiredDeletableWorkflowIdsQuery(
                    workflows,
                    connectionRequestWorkflows,
                    groupMemberRequirements,
                    workflowTypeId: 538,
                    retentionCutoff: cutoff,
                    lastWorkflowId: 16 )
                .ToList();

            CollectionAssert.AreEqual( new[] { 20 }, pagedIds );
        }
    }
}
