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

using Moq;

using Rock.Data;
using Rock.Model;
using Rock.Tests.Shared;
using Rock.Tests.Shared.TestFramework;

namespace Rock.Tests.Model
{
    [TestClass]
    public class LearningProgramServiceTests
    {
        #region CanDelete

        [TestMethod]
        public void CanDelete_WithIncludeSecondLvl_ReturnsFalseWhenSingleExternalCourseRequiresProgramCourse()
        {
            using ( TestHelper.CreateScopedRockAppWithMockDatabase() )
            {
                var rockContextMock = MockDatabaseHelper.CreateRockContextMock();
                var rockContext = rockContextMock.Object;

                var targetProgram = new LearningProgram { Id = 1, Name = "Foundations" };
                var otherProgram = new LearningProgram { Id = 2, Name = "Leadership" };

                rockContext.Set<LearningProgram>().Add( targetProgram );
                rockContext.Set<LearningProgram>().Add( otherProgram );

                rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 10, LearningProgramId = 1, Name = "Foundations 101" } );
                rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 20, LearningProgramId = 2, Name = "Leadership 201" } );

                rockContext.Set<LearningCourseRequirement>().Add( new LearningCourseRequirement
                {
                    Id = 100,
                    LearningCourseId = 20,
                    RequiredLearningCourseId = 10
                } );

                var service = new LearningProgramService( rockContext );
                var canDelete = service.CanDelete( targetProgram, out var errorMessage, includeSecondLvl: true );

                Assert.IsFalse( canDelete );
                Assert.AreEqual(
                    "This Learning Program contains a Learning Course that is required by course: Leadership 201.",
                    errorMessage );
            }
        }

        [TestMethod]
        public void CanDelete_WithIncludeSecondLvl_ReturnsFalseWithPluralMessageWhenMultipleExternalCoursesRequireProgramCourses()
        {
            using ( TestHelper.CreateScopedRockAppWithMockDatabase() )
            {
                var rockContextMock = MockDatabaseHelper.CreateRockContextMock();
                var rockContext = rockContextMock.Object;

                var targetProgram = new LearningProgram { Id = 1, Name = "Foundations" };
                var otherProgram = new LearningProgram { Id = 2, Name = "Leadership" };

                rockContext.Set<LearningProgram>().Add( targetProgram );
                rockContext.Set<LearningProgram>().Add( otherProgram );

                rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 10, LearningProgramId = 1, Name = "Foundations 101" } );
                rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 11, LearningProgramId = 1, Name = "Foundations 102" } );
                rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 20, LearningProgramId = 2, Name = "Leadership 301" } );
                rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 21, LearningProgramId = 2, Name = "Discipleship 201" } );

                // External courses require courses in targetProgram (including duplicate dependency from course 20).
                rockContext.Set<LearningCourseRequirement>().Add( new LearningCourseRequirement { Id = 100, LearningCourseId = 20, RequiredLearningCourseId = 10 } );
                rockContext.Set<LearningCourseRequirement>().Add( new LearningCourseRequirement { Id = 101, LearningCourseId = 20, RequiredLearningCourseId = 11 } );
                rockContext.Set<LearningCourseRequirement>().Add( new LearningCourseRequirement { Id = 102, LearningCourseId = 21, RequiredLearningCourseId = 10 } );

                var service = new LearningProgramService( rockContext );
                var canDelete = service.CanDelete( targetProgram, out var errorMessage, includeSecondLvl: true );

                Assert.IsFalse( canDelete );
                Assert.AreEqual(
                    "This Learning Program contains a Learning Course that is required by courses: Discipleship 201 and Leadership 301.",
                    errorMessage );
            }
        }

        [TestMethod]
        public void CanDelete_WithIncludeSecondLvl_ReturnsTrueWhenOnlyIntraProgramRequirementsExist()
        {
            var rockContextMock = MockDatabaseHelper.CreateRockContextMock();
            var rockContext = rockContextMock.Object;

            var targetProgram = new LearningProgram { Id = 1, Name = "Foundations" };
            rockContext.Set<LearningProgram>().Add( targetProgram );

            rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 10, LearningProgramId = 1, Name = "Foundations 101" } );
            rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 11, LearningProgramId = 1, Name = "Foundations 102" } );

            // Intra-program requirement: both courses belong to targetProgram.
            rockContext.Set<LearningCourseRequirement>().Add( new LearningCourseRequirement
            {
                Id = 100,
                LearningCourseId = 11,
                RequiredLearningCourseId = 10
            } );

            var service = new LearningProgramService( rockContext );
            var canDelete = service.CanDelete( targetProgram, out var errorMessage, includeSecondLvl: true );

            Assert.IsTrue( canDelete );
            Assert.AreEqual( string.Empty, errorMessage );
        }

        [TestMethod]
        public void CanDelete_WithIncludeSecondLvl_ReturnsTrueWhenProgramCourseRequiresExternalCourse()
        {
            var rockContextMock = MockDatabaseHelper.CreateRockContextMock();
            var rockContext = rockContextMock.Object;

            var targetProgram = new LearningProgram { Id = 1, Name = "Leadership" };
            var otherProgram = new LearningProgram { Id = 2, Name = "Foundations" };

            rockContext.Set<LearningProgram>().Add( targetProgram );
            rockContext.Set<LearningProgram>().Add( otherProgram );

            rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 10, LearningProgramId = 1, Name = "Leadership 201" } );
            rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 20, LearningProgramId = 2, Name = "Foundations 101" } );

            // Outbound requirement: targetProgram's course requires otherProgram's course.
            rockContext.Set<LearningCourseRequirement>().Add( new LearningCourseRequirement
            {
                Id = 100,
                LearningCourseId = 10,
                RequiredLearningCourseId = 20
            } );

            var service = new LearningProgramService( rockContext );
            var canDelete = service.CanDelete( targetProgram, out var errorMessage, includeSecondLvl: true );

            Assert.IsTrue( canDelete );
            Assert.AreEqual( string.Empty, errorMessage );
        }

        [TestMethod]
        public void CanDelete_WithIncludeSecondLvl_ReturnsTrueWhenProgramHasNoCourses()
        {
            var rockContextMock = MockDatabaseHelper.CreateRockContextMock();
            var rockContext = rockContextMock.Object;

            var targetProgram = new LearningProgram { Id = 1, Name = "Empty Program" };
            rockContext.Set<LearningProgram>().Add( targetProgram );

            var service = new LearningProgramService( rockContext );
            var canDelete = service.CanDelete( targetProgram, out var errorMessage, includeSecondLvl: true );

            Assert.IsTrue( canDelete );
            Assert.AreEqual( string.Empty, errorMessage );
        }

        #endregion CanDelete

        #region Delete

        [TestMethod]
        public void Delete_RemovesOwnedRequirementsClassesAndProgramAtomicallyInsideSingleTransaction()
        {
            var rockContextMock = MockDatabaseHelper.CreateRockContextMock();
            var rockContext = rockContextMock.Object;

            var targetProgram = new LearningProgram { Id = 1, Name = "Foundations" };
            var otherProgram = new LearningProgram { Id = 2, Name = "Leadership" };
            rockContext.Set<LearningProgram>().Add( targetProgram );
            rockContext.Set<LearningProgram>().Add( otherProgram );

            rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 10, LearningProgramId = 1, Name = "Foundations 101" } );
            rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 11, LearningProgramId = 1, Name = "Foundations 102" } );
            rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 20, LearningProgramId = 2, Name = "Leadership 101" } );
            rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 21, LearningProgramId = 2, Name = "Leadership 201" } );

            // Intra-program requirement (11 -> 10), outbound requirement (10 -> 20), and unrelated other-program requirement (21 -> 20).
            rockContext.Set<LearningCourseRequirement>().Add( new LearningCourseRequirement { Id = 100, LearningCourseId = 11, RequiredLearningCourseId = 10 } );
            rockContext.Set<LearningCourseRequirement>().Add( new LearningCourseRequirement { Id = 101, LearningCourseId = 10, RequiredLearningCourseId = 20 } );
            rockContext.Set<LearningCourseRequirement>().Add( new LearningCourseRequirement { Id = 102, LearningCourseId = 21, RequiredLearningCourseId = 20 } );

            rockContext.Set<LearningClass>().Add( new LearningClass { Id = 200, LearningCourseId = 10, Name = "Fall Class" } );
            rockContext.Set<LearningClass>().Add( new LearningClass { Id = 201, LearningCourseId = 20, Name = "Other Class" } );

            var transactionDepth = 0;
            var transactionCount = 0;
            var saveSnapshots = new List<(bool InTransaction, int RemainingTargetReqs, int RemainingTargetClasses, bool TargetProgramPresent)>();

            rockContextMock.Setup( m => m.WrapTransaction( It.IsAny<Action>() ) ).Callback<Action>( action =>
            {
                transactionCount++;
                transactionDepth++;
                try
                {
                    action();
                }
                finally
                {
                    transactionDepth--;
                }
            } );

            rockContextMock.Setup( m => m.SaveChanges() ).Returns( () =>
            {
                saveSnapshots.Add( (
                    transactionDepth > 0,
                    rockContext.Set<LearningCourseRequirement>().Count( r => r.LearningCourseId == 10 || r.LearningCourseId == 11 ),
                    rockContext.Set<LearningClass>().Count( c => c.LearningCourseId == 10 || c.LearningCourseId == 11 ),
                    rockContext.Set<LearningProgram>().Any( p => p.Id == 1 )
                ) );
                return rockContextMock.ExecuteSaveChanges();
            } );

            var service = new LearningProgramService( rockContext );
            service.Delete( 1 );

            // All saves must happen inside a single WrapTransaction for atomicity.
            Assert.AreEqual( 1, transactionCount );
            Assert.HasCount( 2, saveSnapshots );
            Assert.IsTrue( saveSnapshots.All( s => s.InTransaction ), "All SaveChanges calls must run inside WrapTransaction." );

            // First SaveChanges flushes requirement deletions while the program is still present.
            Assert.AreEqual( 0, saveSnapshots[0].RemainingTargetReqs );
            Assert.IsTrue( saveSnapshots[0].TargetProgramPresent );

            // Second SaveChanges commits class and program deletions inside the same transaction.
            Assert.AreEqual( 0, saveSnapshots[1].RemainingTargetClasses );
            Assert.IsFalse( saveSnapshots[1].TargetProgramPresent );

            // Unrelated program, class, and course requirements must remain intact.
            Assert.IsTrue( rockContext.Set<LearningProgram>().Any( p => p.Id == 2 ) );
            Assert.IsTrue( rockContext.Set<LearningClass>().Any( c => c.Id == 201 ) );
            Assert.AreEqual( 1, rockContext.Set<LearningCourseRequirement>().Count() );
            Assert.IsTrue( rockContext.Set<LearningCourseRequirement>().Any( r => r.Id == 102 ) );
        }

        [TestMethod]
        public void Delete_ThrowsAndLeavesDataUntouched_WhenExternalCourseRequiresProgramCourse()
        {
            using ( TestHelper.CreateScopedRockAppWithMockDatabase() )
            {
                var rockContextMock = MockDatabaseHelper.CreateRockContextMock();
                var rockContext = rockContextMock.Object;

                var targetProgram = new LearningProgram { Id = 1, Name = "Foundations" };
                var otherProgram = new LearningProgram { Id = 2, Name = "Leadership" };
                rockContext.Set<LearningProgram>().Add( targetProgram );
                rockContext.Set<LearningProgram>().Add( otherProgram );

                rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 10, LearningProgramId = 1, Name = "Foundations 101" } );
                rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 11, LearningProgramId = 1, Name = "Foundations 102" } );
                rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 20, LearningProgramId = 2, Name = "Leadership 201" } );

                // Intra-program requirement + cross-program requirement pointing into targetProgram.
                rockContext.Set<LearningCourseRequirement>().Add( new LearningCourseRequirement { Id = 100, LearningCourseId = 11, RequiredLearningCourseId = 10 } );
                rockContext.Set<LearningCourseRequirement>().Add( new LearningCourseRequirement { Id = 101, LearningCourseId = 20, RequiredLearningCourseId = 10 } );
                rockContext.Set<LearningClass>().Add( new LearningClass { Id = 200, LearningCourseId = 10, Name = "Fall Class" } );

                var transactionCount = 0;
                var saveCount = 0;
                rockContextMock.Setup( m => m.WrapTransaction( It.IsAny<Action>() ) ).Callback<Action>( action =>
                {
                    transactionCount++;
                    action();
                } );
                rockContextMock.Setup( m => m.SaveChanges() ).Returns( () =>
                {
                    saveCount++;
                    return 0;
                } );

                var service = new LearningProgramService( rockContext );
                var ex = Assert.ThrowsExactly<InvalidOperationException>( () => service.Delete( 1 ) );

                StringAssert.Contains( ex.Message, "Leadership 201" );
                Assert.AreEqual( 0, transactionCount );
                Assert.AreEqual( 0, saveCount );
                Assert.AreEqual( 2, rockContext.Set<LearningCourseRequirement>().Count() );
                Assert.AreEqual( 1, rockContext.Set<LearningClass>().Count() );
                Assert.AreEqual( 2, rockContext.Set<LearningProgram>().Count() );
            }
        }

        [TestMethod]
        public void Delete_DoesNothing_WhenProgramNotFound()
        {
            var rockContextMock = MockDatabaseHelper.CreateRockContextMock();
            var rockContext = rockContextMock.Object;

            var transactionCount = 0;
            rockContextMock.Setup( m => m.WrapTransaction( It.IsAny<Action>() ) ).Callback<Action>( action =>
            {
                transactionCount++;
                action();
            } );

            var service = new LearningProgramService( rockContext );
            service.Delete( 999 );

            Assert.AreEqual( 0, transactionCount );
        }

        [TestMethod]
        public void Delete_SavesOnceInsideWrapTransaction_WhenProgramHasNoRequirements()
        {
            var rockContextMock = MockDatabaseHelper.CreateRockContextMock();
            var rockContext = rockContextMock.Object;

            rockContext.Set<LearningProgram>().Add( new LearningProgram { Id = 1, Name = "Simple Program" } );
            rockContext.Set<LearningCourse>().Add( new LearningCourse { Id = 10, LearningProgramId = 1, Name = "Course 101" } );

            var inTransaction = false;
            var savesInsideTransaction = 0;
            var savesOutsideTransaction = 0;

            rockContextMock.Setup( m => m.WrapTransaction( It.IsAny<Action>() ) ).Callback<Action>( action =>
            {
                inTransaction = true;
                try
                {
                    action();
                }
                finally
                {
                    inTransaction = false;
                }
            } );

            rockContextMock.Setup( m => m.SaveChanges() ).Returns( () =>
            {
                if ( inTransaction )
                {
                    savesInsideTransaction++;
                }
                else
                {
                    savesOutsideTransaction++;
                }

                return rockContextMock.ExecuteSaveChanges();
            } );

            var service = new LearningProgramService( rockContext );
            service.Delete( 1 );

            Assert.AreEqual( 1, savesInsideTransaction );
            Assert.AreEqual( 0, savesOutsideTransaction );
            Assert.IsFalse( rockContext.Set<LearningProgram>().Any( p => p.Id == 1 ) );
        }

        #endregion Delete
    }
}
