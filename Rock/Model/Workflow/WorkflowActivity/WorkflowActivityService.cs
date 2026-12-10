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

using Rock.Data;

namespace Rock.Model
{
    /// <summary>
    /// Service/Data access class for <see cref="Rock.Model.WorkflowActivity"/> entity objects.
    /// </summary>
    public partial class WorkflowActivityService
    {
        /// <summary>
        /// Default batch size for set-based deletes (kept below SQL Server's 5,000-row lock escalation threshold).
        /// </summary>
        public const int DefaultBulkDeleteBatchSize = 1500;

        /// <summary>
        /// Deletes all <see cref="WorkflowActivity"/> records (along with their child <see cref="WorkflowAction"/>
        /// rows and self-referencing <see cref="WorkflowActivity.ActivatedByActivityId"/> links) for the specified
        /// <see cref="WorkflowActivityType"/> using batched set-based SQL statements that participate in the
        /// current <see cref="RockContext"/> transaction.
        /// </summary>
        /// <param name="activityTypeId">The identifier of the <see cref="WorkflowActivityType"/> whose activities should be deleted.</param>
        /// <param name="batchSize">The maximum number of rows to modify per SQL batch.</param>
        /// <returns>The total number of <see cref="WorkflowActivity"/> rows deleted.</returns>
        public int DeleteByActivityTypeId( int activityTypeId, int batchSize = DefaultBulkDeleteBatchSize )
        {
            if ( batchSize <= 0 )
            {
                throw new ArgumentOutOfRangeException( nameof( batchSize ), "Batch size must be greater than zero." );
            }

            // 1. Delete child WorkflowAction rows in bounded batches first to avoid cascading table-lock escalation.
            const string deleteChildActionsSql = @"
DELETE TOP (@p1) wa
FROM [WorkflowAction] wa
INNER JOIN [WorkflowActivity] act ON wa.[ActivityId] = act.[Id]
WHERE act.[ActivityTypeId] = @p0";

            ExecuteBatchedCommand( deleteChildActionsSql, activityTypeId, batchSize );

            // 2. Clear self-referencing ActivatedByActivityId pointers (FK has ON DELETE NO ACTION).
            const string clearActivatedBySql = @"
UPDATE TOP (@p1) child
SET child.[ActivatedByActivityId] = NULL
FROM [WorkflowActivity] child
INNER JOIN [WorkflowActivity] parent ON child.[ActivatedByActivityId] = parent.[Id]
WHERE parent.[ActivityTypeId] = @p0";

            ExecuteBatchedCommand( clearActivatedBySql, activityTypeId, batchSize );

            // 3. Delete the WorkflowActivity rows themselves in bounded batches.
            const string deleteActivitiesSql = @"
DELETE TOP (@p1)
FROM [WorkflowActivity]
WHERE [ActivityTypeId] = @p0";

            return ExecuteBatchedCommand( deleteActivitiesSql, activityTypeId, batchSize );
        }

        /// <summary>
        /// Executes a parameterized SQL command on the underlying context database.
        /// </summary>
        /// <param name="sql">The SQL command text.</param>
        /// <param name="parameters">The command parameters.</param>
        /// <returns>The number of rows affected.</returns>
        protected virtual int ExecuteSqlCommand( string sql, params object[] parameters )
        {
            return Context.Database.ExecuteSqlCommand( sql, parameters );
        }

        private int ExecuteBatchedCommand( string sql, int activityTypeId, int batchSize )
        {
            int totalAffected = 0;
            int batchAffected;

            do
            {
                batchAffected = ExecuteSqlCommand( sql, activityTypeId, batchSize );
                totalAffected += batchAffected;
            }
            while ( batchAffected >= batchSize );

            return totalAffected;
        }
    }
}
