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
using System.Data.Entity;
using System.Linq;

using Rock.Data;
using Rock.Enums.Lms;
using Rock.Lava;
using Rock.Lms;
using Rock.Utility;

namespace Rock.Model
{
    public partial class LearningProgramService
    {
        /// <summary>
        /// Determines whether the specified <see cref="LearningProgram"/> can be deleted.
        /// Performs additional checks that are missing from the
        /// auto-generated <see cref="CanDelete(LearningProgram, out string)"/>.
        /// </summary>
        /// <param name="item">The <see cref="LearningProgram"/> to evaluate.</param>
        /// <param name="errorMessage">The error message explaining why the program cannot be deleted.</param>
        /// <param name="includeSecondLvl">If set to <c>true</c>, verifies that no courses in other learning programs require a course in this program.</param>
        /// <returns>
        ///   <c>true</c> if this instance can delete the specified item; otherwise, <c>false</c>.
        /// </returns>
        public bool CanDelete( LearningProgram item, out string errorMessage, bool includeSecondLvl )
        {
            errorMessage = string.Empty;

            if ( item == null )
            {
                return true;
            }

            if ( !CanDelete( item, out errorMessage ) )
            {
                return false;
            }

            if ( includeSecondLvl )
            {
                var rockContext = ( RockContext ) Context;
                var courseService = new LearningCourseService( rockContext );
                var programCourseIds = courseService
                    .Queryable()
                    .Where( c => c.LearningProgramId == item.Id )
                    .Select( c => c.Id )
                    .ToList();

                if ( programCourseIds.Any() )
                {
                    var dependentCourseIds = new LearningCourseRequirementService( rockContext )
                        .Queryable()
                        .Where( r => programCourseIds.Contains( r.RequiredLearningCourseId )
                            && !programCourseIds.Contains( r.LearningCourseId ) )
                        .Select( r => r.LearningCourseId )
                        .Distinct()
                        .ToList();

                    if ( dependentCourseIds.Any() )
                    {
                        var dependentCourseNames = courseService
                            .Queryable()
                            .Where( c => dependentCourseIds.Contains( c.Id ) )
                            .Select( c => c.Name )
                            .Where( n => n != null && n != string.Empty )
                            .Distinct()
                            .OrderBy( n => n )
                            .ToList();

                        if ( dependentCourseNames.Any() )
                        {
                            errorMessage = string.Format(
                                "This {0} contains a {1} that is required by {2}: {3}.",
                                LearningProgram.FriendlyTypeName,
                                LearningCourse.FriendlyTypeName,
                                "course".PluralizeIf( dependentCourseNames.Count != 1 ),
                                dependentCourseNames.JoinStringsWithCommaAnd() );
                        }
                        else
                        {
                            errorMessage = string.Format(
                                "This {0} contains a {1} that is required by another {1}.",
                                LearningProgram.FriendlyTypeName,
                                LearningCourse.FriendlyTypeName );
                        }

                        return false;
                    }
                }
            }

            return true;
        }

        /// <summary>
        /// Deletes the <see cref="LearningProgram"/> for the specified <paramref name="programId"/>
        /// and commits the changes within a single transaction.
        /// Includes deleting related data like <see cref="LearningCourseRequirement"/>,
        /// <see cref="LearningClassActivity"/>, <see cref="LearningClassAnnouncement"/>,
        /// <see cref="LearningClassContentPage"/> and <see cref="LearningParticipant"/> records.
        /// </summary>
        /// <param name="programId">The identifier of the <see cref="LearningProgram"/> to delete.</param>
        public void Delete( int programId )
        {
            var rockContext = ( RockContext ) Context;
            var program = Queryable().FirstOrDefault( p => p.Id == programId );

            if ( program == null )
            {
                return;
            }

            if ( !CanDelete( program, out var errorMessage, includeSecondLvl: true ) )
            {
                throw new InvalidOperationException( errorMessage );
            }

            rockContext.WrapTransaction( () =>
            {
                var courseIds = new LearningCourseService( rockContext )
                    .Queryable()
                    .Where( c => c.LearningProgramId == programId )
                    .Select( c => c.Id )
                    .ToList();

                if ( courseIds.Any() )
                {
                    // Delete course requirements owned by courses in this program before deleting
                    // classes or the program. Both FKs on LearningCourseRequirement are required
                    // and non-cascading. Cross-program dependents are blocked by CanDelete above.
                    var requirementService = new LearningCourseRequirementService( rockContext );
                    var requirements = requirementService
                        .Queryable()
                        .Where( r => courseIds.Contains( r.LearningCourseId ) )
                        .ToList();

                    if ( requirements.Any() )
                    {
                        requirementService.DeleteRange( requirements );
                        rockContext.SaveChanges();
                    }

                    var learningClassService = new LearningClassService( rockContext );
                    var classes = learningClassService
                        .Queryable()
                        .Include( c => c.LearningClassActivities )
                        .Include( c => c.LearningParticipants )
                        .Include( c => c.ContentPages )
                        .Include( c => c.Announcements )
                        .Where( c => courseIds.Contains( c.LearningCourseId ) )
                        .ToList();

                    if ( classes.Any() )
                    {
                        learningClassService.DeleteRange( classes );
                    }
                }

                program = Queryable()
                    .Include( p => p.LearningCourses )
                    .Include( p => p.LearningSemesters )
                    .Include( p => p.LearningProgramCompletions )
                    .FirstOrDefault( p => p.Id == programId );

                if ( program != null )
                {
                    base.Delete( program );
                    rockContext.SaveChanges();
                }
            } );
        }

        /// <summary>
        /// Get a list of <see cref="LearningSemester"/> for the specified Learning Program.
        /// </summary>
        /// <param name="learningProgramId">The </param>
        /// <returns></returns>
        public IQueryable<LearningSemester> GetSemesters( int learningProgramId )
        {
            return Queryable()
                .Where( p => p.Id == learningProgramId )
                .Include( p => p.LearningSemesters )
                .SelectMany( p => p.LearningSemesters );
        }

        /// <summary>
        /// Gets the default <see cref="LearningSemester"/> for the specified Learning Program.
        /// </summary>
        /// <param name="learningProgramId">The identifier of the <see cref="LearningProgram"/> to get the default semester for.</param>
        /// <returns></returns>
        public LearningSemester GetDefaultSemester( int learningProgramId )
        {
            var now = RockDateTime.Now;
            return learningProgramId > 0 ? Queryable()
                .Where( p => p.Id == learningProgramId )
                .Include( p => p.LearningSemesters )
                .Select( p => p.LearningSemesters.FirstOrDefault( s => !s.EndDate.HasValue || s.EndDate >= now ) )
                .FirstOrDefault() :
                default;
        }

        /// <summary>
        /// Gets a list of several Key Performance Indicators for the specified Learning Program.
        /// </summary>
        /// <param name="learningProgramId">The identifier of the learning program for which to get the KPIs.</param>
        /// <returns>An object containing the KPI values.</returns>
        public LearningProgramKpis GetProgramKpis( int learningProgramId )
        {
            var context = ( RockContext ) Context;
            var now = RockDateTime.Now;

            // Get the class and student data in aggregate together.
            var classAndStudentData = new LearningClassService( context )
                .Queryable()
                .AsNoTracking()
                .Where( c => c.IsActive )
                .Where( c => c.LearningCourse.LearningProgramId == learningProgramId )
                .Where( c => ( !c.LearningSemester.EndDate.HasValue || c.LearningSemester.EndDate >= now ) )
                .Where( c => ( !c.LearningSemester.StartDate.HasValue || c.LearningSemester.StartDate <= now ) )
                .Select( c => new
                {
                    ClassId = c.Id,
                    PersonIds = c.LearningParticipants
                        .Where( p => !p.GroupRole.IsLeader )
                        .Where( p => p.LearningCompletionStatus == LearningCompletionStatus.Incomplete )
                        .Select( s => s.PersonId )
                } ).ToList();

            var completions = new LearningProgramCompletionService( context )
                .Queryable()
                .AsNoTracking()
                .Count( p => p.LearningProgramId == learningProgramId && p.CompletionStatus == CompletionStatus.Completed );

            return new LearningProgramKpis
            {
                ActiveClasses = classAndStudentData.Select( c => c.ClassId ).Distinct().Count(),
                ActiveStudents = classAndStudentData.SelectMany( c => c.PersonIds ).Distinct().Count(),
                Completions = completions
            };
        }

        /// <summary>
        /// Gets a list of active, public programs, optionally filtered to the specified categoryIds and optionally with completion status for the specified person.
        /// Security is enforced based on EnforcePublicSecurity, view authorization, and participant status.
        /// </summary>
        /// <param name="personId">The identifier of the <see cref="Person"/> to include completion status and apply user-specific security for.</param>
        /// <param name="publicOnly"><c>true</c> to include <see cref="LearningProgram"/> records whose IsPublic property is true; <c>false</c> to include regardless of IsPublic.</param>
        /// <param name="categoryGuids">The optional list of category Guids to filter for.</param>
        /// <returns>An enumerable of PublicLearningProgramBag.</returns>
        public List<PublicLearningProgramBag> GetPublicPrograms( int personId = 0, bool publicOnly = true, params Guid[] categoryGuids )
        {
            var rockContext = ( RockContext ) Context;
            var currentPerson = personId > 0 ? new PersonService( rockContext ).GetNoTracking( personId ) : null;

            var programsQuery = Queryable()
                .AsNoTracking()
                .Include( p => p.ImageBinaryFile )
                .Include( p => p.Category )
                .Where( p =>
                    p.IsActive
                    && ( p.IsPublic || !publicOnly ) );

            if ( categoryGuids.Any() )
            {
                programsQuery = programsQuery.Where( p => p.Category != null && categoryGuids.Contains( p.Category.Guid ) );
            }

            var participantProgramIds = new HashSet<int>();
            List<LearningProgramCompletion> personCompletions = null;

            if ( currentPerson != null )
            {
                participantProgramIds = new LearningClassService( rockContext )
                    .GetStudentClasses( personId )
                    .AsNoTracking()
                    .Select( c => c.LearningCourse.LearningProgramId )
                    .ToHashSet();

                personCompletions = new LearningProgramCompletionService( rockContext )
                    .Queryable()
                    .AsNoTracking()
                    .Where( lpc => lpc.PersonAlias.PersonId == personId )
                    .OrderByDescending( lpc => lpc.StartDate )
                    .ToList();
            }

            var programs = programsQuery.ToList()
                .Where( p => !p.EnforcePublicSecurity || p.IsAuthorized( Rock.Security.Authorization.VIEW, currentPerson ) || participantProgramIds.Contains( p.Id ) )
                .Select( p => new PublicLearningProgramBag
                {
                    Id = p.Id,
                    PublicName = p.PublicName,
                    Summary = p.Summary,
                    Category = p.Category?.Name,
                    CategoryColor = p.Category?.HighlightColor,
                    CompletionStatus = personCompletions?.FirstOrDefault( c => c.LearningProgramId == p.Id )?.CompletionStatus,
                    ConfigurationMode = p.ConfigurationMode,
                    ImageFileGuid = p.ImageBinaryFile?.Guid
                } )
                .ToList();

            foreach ( var program in programs )
            {
                program.IdKey = IdHasher.Instance.GetHash( program.Id );
            }

            return programs;
        }

        #region Nested Lava Classes

        /// <summary>
        /// Represents the Lava enabled data sent to the public programs list block.
        /// </summary>
        public class PublicLearningProgramBag : LavaDataObject
        {
            /// <summary>
            /// Gets or sets the category.
            /// </summary>
            public string Category { get; set; }

            /// <summary>
            /// Gets or sets the highlight color of the category.
            /// </summary>
            public string CategoryColor { get; set; }

            /// <summary>
            /// Gets or sets the completion status of the program for the current person.
            /// </summary>
            public CompletionStatus? CompletionStatus { get; set; }

            /// <summary>
            /// Gets or sets the <see cref="ConfigurationMode"/> for the <see cref="LearningProgram"/>.
            /// </summary>
            public ConfigurationMode ConfigurationMode { get; set; }

            /// <summary>
            /// Gets or sets the link to the course details.
            /// </summary>
            public string CoursesLink { get; set; }

            /// <summary>
            /// Gets or sets the identifier of the <see cref="LearningProgram"/>.
            /// </summary>
            public int Id { get; set; }

            /// <summary>
            /// Gets or sets the IdKey of the <see cref="LearningProgram"/>.
            /// </summary>
            public string IdKey { get; set; }

            /// <summary>
            /// Gets or sets the Guid for the Image file of this Program.
            /// </summary>
            public Guid? ImageFileGuid { get; set; }

            /// <summary>
            /// Gets or sets the Public Name for the <see cref="LearningProgram"/>.
            /// </summary>
            public string PublicName { get; set; }

            /// <summary>
            /// Gets or sets the Summary for the <see cref="LearningProgram"/>.
            /// </summary>
            public string Summary { get; set; }
        }

        #endregion
    }
}