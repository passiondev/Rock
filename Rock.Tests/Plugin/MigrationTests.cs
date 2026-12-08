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
using Microsoft.VisualStudio.TestTools.UnitTesting;

using Rock.Plugin;

namespace Rock.Tests.Plugin
{
    [TestClass]
    public class MigrationTests
    {
        #region GuardDefinedTypeGuidQualifierUpdate

        [TestMethod]
        public void GuardDefinedTypeGuidQualifierUpdate_VerbatimCheckrSql_AppendsNotExistsGuardUsingBracketedAlias()
        {
            const string sql = @"
            UPDATE[aq] SET[key] = 'definedtype', [Value] = CAST( [dt].[Id] as varchar(5) )
			FROM[AttributeQualifier][aq]
            INNER JOIN[Attribute][a] ON[a].[Id] = [aq].[AttributeId]
        INNER JOIN[FieldType] [ft] ON[ft].[Id] = [a].[FieldTypeId]
        INNER JOIN[DefinedType] [dt] ON CAST( [dt].[guid] AS varchar(50) ) = [aq].[value]
        WHERE[ft].[class] = 'Rock.Field.Types.DefinedValueFieldType'
			AND[aq].[key] = 'definedtypeguid'";

            var result = Migration.GuardDefinedTypeGuidQualifierUpdate( sql );

            const string expectedGuard = " AND NOT EXISTS ( SELECT 1 FROM [dbo].[AttributeQualifier] [existing_aq] WHERE [existing_aq].[AttributeId] = [aq].[AttributeId] AND [existing_aq].[Key] = 'definedtype' )";
            Assert.AreEqual( sql + expectedGuard, result );
        }

        [TestMethod]
        public void GuardDefinedTypeGuidQualifierUpdate_UnbracketedAliasAndCaseWhitespaceVariations_AppendsNotExistsGuardUsingExactAlias()
        {
            const string sql = @"
                update aq
                set Value = CONVERT( varchar(50), dt.Id ),
                    aq.Key = 'DefinedType'
                from dbo.AttributeQualifier as aq
                inner join Attribute a on a.Id = aq.AttributeId
                inner join FieldType ft on ft.Id = a.FieldTypeId
                inner join DefinedType dt on LOWER( CAST( dt.Guid AS varchar(50) ) ) = LOWER( aq.Value )
                where LOWER( aq.Key ) = N'DefinedTypeGuid'
                  and ft.Class = 'Rock.Field.Types.DefinedValueFieldType'
            ";

            var result = Migration.GuardDefinedTypeGuidQualifierUpdate( sql );

            const string expectedGuard = " AND NOT EXISTS ( SELECT 1 FROM [dbo].[AttributeQualifier] [existing_aq] WHERE [existing_aq].[AttributeId] = aq.[AttributeId] AND [existing_aq].[Key] = 'definedtype' )";
            StringAssert.Contains( result, "'Rock.Field.Types.DefinedValueFieldType'" + expectedGuard );
        }

        [TestMethod]
        public void GuardDefinedTypeGuidQualifierUpdate_TableNameTargetWithoutAlias_AppendsNotExistsGuardUsingTableName()
        {
            const string bracketedTableSql = @"
                UPDATE [AttributeQualifier]
                SET [Key] = 'definedtype', [Value] = CAST( [dt].[Id] AS varchar(5) )
                FROM [AttributeQualifier]
                INNER JOIN [Attribute] [a] ON [a].[Id] = [AttributeQualifier].[AttributeId]
                INNER JOIN [FieldType] [ft] ON [ft].[Id] = [a].[FieldTypeId]
                INNER JOIN [DefinedType] [dt] ON CAST( [dt].[Guid] AS varchar(50) ) = [AttributeQualifier].[Value]
                WHERE [ft].[Class] = 'Rock.Field.Types.DefinedValueFieldType'
                  AND [AttributeQualifier].[Key] = 'definedtypeguid'";

            var bracketedResult = Migration.GuardDefinedTypeGuidQualifierUpdate( bracketedTableSql );

            Assert.AreEqual(
                bracketedTableSql + " AND NOT EXISTS ( SELECT 1 FROM [dbo].[AttributeQualifier] [existing_aq] WHERE [existing_aq].[AttributeId] = [AttributeQualifier].[AttributeId] AND [existing_aq].[Key] = 'definedtype' )",
                bracketedResult );

            const string schemaQualifiedSql = @"
                UPDATE [dbo].[AttributeQualifier]
                SET [Key] = 'definedtype'
                WHERE [Key] = 'definedtypeguid'";

            var schemaQualifiedResult = Migration.GuardDefinedTypeGuidQualifierUpdate( schemaQualifiedSql );

            Assert.AreEqual(
                schemaQualifiedSql + " AND NOT EXISTS ( SELECT 1 FROM [dbo].[AttributeQualifier] [existing_aq] WHERE [existing_aq].[AttributeId] = [dbo].[AttributeQualifier].[AttributeId] AND [existing_aq].[Key] = 'definedtype' )",
                schemaQualifiedResult );
        }

        [TestMethod]
        public void GuardDefinedTypeGuidQualifierUpdate_CustomAliasInJoin_AppendsNotExistsGuardUsingCustomAlias()
        {
            const string sql = @"
                UPDATE [qual]
                SET [Key] = 'definedtype', [Value] = CAST( [dt].[Id] AS varchar(10) )
                FROM [Attribute] [a]
                INNER JOIN [dbo].[AttributeQualifier] AS [qual] ON [qual].[AttributeId] = [a].[Id]
                INNER JOIN [FieldType] [ft] ON [ft].[Id] = [a].[FieldTypeId]
                INNER JOIN [DefinedType] [dt] ON CAST( [dt].[Guid] AS varchar(50) ) = [qual].[Value]
                WHERE [ft].[Class] = 'Rock.Field.Types.DefinedValueFieldType'
                  AND [qual].[Key] = 'definedtypeguid'";

            var result = Migration.GuardDefinedTypeGuidQualifierUpdate( sql );

            Assert.AreEqual(
                sql + " AND NOT EXISTS ( SELECT 1 FROM [dbo].[AttributeQualifier] [existing_aq] WHERE [existing_aq].[AttributeId] = [qual].[AttributeId] AND [existing_aq].[Key] = 'definedtype' )",
                result );
        }

        [TestMethod]
        public void GuardDefinedTypeGuidQualifierUpdate_MultiStatementBatchWithSemicolon_RewritesOnlyUpdateAndPreservesTrailingStatements()
        {
            const string sql = @"
                DECLARE @Now DATETIME = GETDATE();

                UPDATE [aq] SET [key] = 'definedtype', [Value] = CAST( [dt].[Id] as varchar(5) )
                FROM [AttributeQualifier] [aq]
                INNER JOIN [Attribute] [a] ON [a].[Id] = [aq].[AttributeId]
                INNER JOIN [FieldType] [ft] ON [ft].[Id] = [a].[FieldTypeId]
                INNER JOIN [DefinedType] [dt] ON CAST( [dt].[guid] AS varchar(50) ) = [aq].[value]
                WHERE [ft].[class] = 'Rock.Field.Types.DefinedValueFieldType'
                  AND [aq].[key] = 'definedtypeguid';

                INSERT INTO [AttributeQualifier] ( [IsSystem], [AttributeId], [Key], [Value], [Guid] )
                VALUES ( 0, 1, 'other', 'value', NEWID() );";

            var result = Migration.GuardDefinedTypeGuidQualifierUpdate( sql );

            const string expected = @"
                DECLARE @Now DATETIME = GETDATE();

                UPDATE [aq] SET [key] = 'definedtype', [Value] = CAST( [dt].[Id] as varchar(5) )
                FROM [AttributeQualifier] [aq]
                INNER JOIN [Attribute] [a] ON [a].[Id] = [aq].[AttributeId]
                INNER JOIN [FieldType] [ft] ON [ft].[Id] = [a].[FieldTypeId]
                INNER JOIN [DefinedType] [dt] ON CAST( [dt].[guid] AS varchar(50) ) = [aq].[value]
                WHERE [ft].[class] = 'Rock.Field.Types.DefinedValueFieldType'
                  AND [aq].[key] = 'definedtypeguid' AND NOT EXISTS ( SELECT 1 FROM [dbo].[AttributeQualifier] [existing_aq] WHERE [existing_aq].[AttributeId] = [aq].[AttributeId] AND [existing_aq].[Key] = 'definedtype' );

                INSERT INTO [AttributeQualifier] ( [IsSystem], [AttributeId], [Key], [Value], [Guid] )
                VALUES ( 0, 1, 'other', 'value', NEWID() );";

            Assert.AreEqual( expected, result );
        }

        [TestMethod]
        public void GuardDefinedTypeGuidQualifierUpdate_MultiStatementBatchWithoutSemicolon_RewritesOnlyUpdateAndPreservesFollowingStatement()
        {
            const string sql = @"
                IF EXISTS ( SELECT 1 FROM [DefinedType] )
                BEGIN
                    UPDATE [aq] SET [key] = 'definedtype', [Value] = CAST( [dt].[Id] as varchar(5) )
                    FROM [AttributeQualifier] [aq]
                    INNER JOIN [Attribute] [a] ON [a].[Id] = [aq].[AttributeId]
                    INNER JOIN [FieldType] [ft] ON [ft].[Id] = [a].[FieldTypeId]
                    INNER JOIN [DefinedType] [dt] ON CAST( [dt].[guid] AS varchar(50) ) = [aq].[value]
                    WHERE [ft].[class] = 'Rock.Field.Types.DefinedValueFieldType'
                      AND [aq].[key] = 'definedtypeguid'
                    UPDATE [Attribute] SET [Name] = 'Updated' WHERE [Id] = 1
                END";

            var result = Migration.GuardDefinedTypeGuidQualifierUpdate( sql );

            const string expected = @"
                IF EXISTS ( SELECT 1 FROM [DefinedType] )
                BEGIN
                    UPDATE [aq] SET [key] = 'definedtype', [Value] = CAST( [dt].[Id] as varchar(5) )
                    FROM [AttributeQualifier] [aq]
                    INNER JOIN [Attribute] [a] ON [a].[Id] = [aq].[AttributeId]
                    INNER JOIN [FieldType] [ft] ON [ft].[Id] = [a].[FieldTypeId]
                    INNER JOIN [DefinedType] [dt] ON CAST( [dt].[guid] AS varchar(50) ) = [aq].[value]
                    WHERE [ft].[class] = 'Rock.Field.Types.DefinedValueFieldType'
                      AND [aq].[key] = 'definedtypeguid' AND NOT EXISTS ( SELECT 1 FROM [dbo].[AttributeQualifier] [existing_aq] WHERE [existing_aq].[AttributeId] = [aq].[AttributeId] AND [existing_aq].[Key] = 'definedtype' )
                    UPDATE [Attribute] SET [Name] = 'Updated' WHERE [Id] = 1
                END";

            Assert.AreEqual( expected, result );
        }

        [TestMethod]
        public void GuardDefinedTypeGuidQualifierUpdate_BatchWithEarlierIfNotExists_StillGuardsSubsequentUpdate()
        {
            const string sql = @"
                IF NOT EXISTS ( SELECT 1 FROM [AttributeQualifier] WHERE [Guid] = '00000000-0000-0000-0000-000000000001' )
                BEGIN
                    INSERT INTO [AttributeQualifier] ( [IsSystem], [AttributeId], [Key], [Value], [Guid] )
                    VALUES ( 0, 1, 'definedtypeguid', '00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001' )
                END

                UPDATE [aq] SET [key] = 'definedtype', [Value] = CAST( [dt].[Id] as varchar(5) )
                FROM [AttributeQualifier] [aq]
                INNER JOIN [Attribute] [a] ON [a].[Id] = [aq].[AttributeId]
                INNER JOIN [FieldType] [ft] ON [ft].[Id] = [a].[FieldTypeId]
                INNER JOIN [DefinedType] [dt] ON CAST( [dt].[guid] AS varchar(50) ) = [aq].[value]
                WHERE [ft].[class] = 'Rock.Field.Types.DefinedValueFieldType'
                  AND [aq].[key] = 'definedtypeguid'";

            var result = Migration.GuardDefinedTypeGuidQualifierUpdate( sql );

            const string expectedGuard = " AND NOT EXISTS ( SELECT 1 FROM [dbo].[AttributeQualifier] [existing_aq] WHERE [existing_aq].[AttributeId] = [aq].[AttributeId] AND [existing_aq].[Key] = 'definedtype' )";
            Assert.AreEqual( sql + expectedGuard, result );
        }

        [TestMethod]
        public void GuardDefinedTypeGuidQualifierUpdate_TrailingLineComment_InsertsGuardBeforeComment()
        {
            const string sql = @"
                UPDATE [aq] SET [key] = 'definedtype', [Value] = CAST( [dt].[Id] as varchar(5) )
                FROM [AttributeQualifier] [aq]
                INNER JOIN [Attribute] [a] ON [a].[Id] = [aq].[AttributeId]
                INNER JOIN [FieldType] [ft] ON [ft].[Id] = [a].[FieldTypeId]
                INNER JOIN [DefinedType] [dt] ON CAST( [dt].[guid] AS varchar(50) ) = [aq].[value]
                WHERE [ft].[class] = 'Rock.Field.Types.DefinedValueFieldType'
                  AND [aq].[key] = 'definedtypeguid' -- convert plugin definedtypeguid";

            var result = Migration.GuardDefinedTypeGuidQualifierUpdate( sql );

            const string expected = @"
                UPDATE [aq] SET [key] = 'definedtype', [Value] = CAST( [dt].[Id] as varchar(5) )
                FROM [AttributeQualifier] [aq]
                INNER JOIN [Attribute] [a] ON [a].[Id] = [aq].[AttributeId]
                INNER JOIN [FieldType] [ft] ON [ft].[Id] = [a].[FieldTypeId]
                INNER JOIN [DefinedType] [dt] ON CAST( [dt].[guid] AS varchar(50) ) = [aq].[value]
                WHERE [ft].[class] = 'Rock.Field.Types.DefinedValueFieldType'
                  AND [aq].[key] = 'definedtypeguid' AND NOT EXISTS ( SELECT 1 FROM [dbo].[AttributeQualifier] [existing_aq] WHERE [existing_aq].[AttributeId] = [aq].[AttributeId] AND [existing_aq].[Key] = 'definedtype' ) -- convert plugin definedtypeguid";

            Assert.AreEqual( expected, result );
        }

        [TestMethod]
        public void GuardDefinedTypeGuidQualifierUpdate_AlreadyGuardedWithNotExists_ReturnsUnchanged()
        {
            const string sql = @"
                UPDATE [aq] SET [key] = 'definedtype', [Value] = CAST( [dt].[Id] as varchar(5) )
                FROM [AttributeQualifier] [aq]
                INNER JOIN [Attribute] [a] ON [a].[Id] = [aq].[AttributeId]
                INNER JOIN [FieldType] [ft] ON [ft].[Id] = [a].[FieldTypeId]
                INNER JOIN [DefinedType] [dt] ON CAST( [dt].[guid] AS varchar(50) ) = [aq].[value]
                WHERE [ft].[class] = 'Rock.Field.Types.DefinedValueFieldType'
                  AND [aq].[key] = 'definedtypeguid'
                  AND NOT EXISTS (
                      SELECT 1
                      FROM [AttributeQualifier] [aq2]
                      WHERE [aq2].[AttributeId] = [aq].[AttributeId]
                        AND [aq2].[Key] = 'definedtype'
                  )";

            var result = Migration.GuardDefinedTypeGuidQualifierUpdate( sql );

            Assert.AreEqual( sql, result );
        }

        [TestMethod]
        public void GuardDefinedTypeGuidQualifierUpdate_CalledTwice_IsIdempotent()
        {
            const string sql = @"
                UPDATE [aq] SET [key] = 'definedtype', [Value] = CAST( [dt].[Id] as varchar(5) )
                FROM [AttributeQualifier] [aq]
                INNER JOIN [Attribute] [a] ON [a].[Id] = [aq].[AttributeId]
                INNER JOIN [FieldType] [ft] ON [ft].[Id] = [a].[FieldTypeId]
                INNER JOIN [DefinedType] [dt] ON CAST( [dt].[guid] AS varchar(50) ) = [aq].[value]
                WHERE [ft].[class] = 'Rock.Field.Types.DefinedValueFieldType'
                  AND [aq].[key] = 'definedtypeguid'";

            var firstPass = Migration.GuardDefinedTypeGuidQualifierUpdate( sql );
            var secondPass = Migration.GuardDefinedTypeGuidQualifierUpdate( firstPass );

            Assert.AreNotEqual( sql, firstPass );
            Assert.AreEqual( firstPass, secondPass );
        }

        [TestMethod]
        public void GuardDefinedTypeGuidQualifierUpdate_UnrelatedSqlStatements_ReturnsUnchanged()
        {
            var unrelatedStatements = new[]
            {
                "SELECT * FROM [AttributeQualifier] WHERE [Key] = 'definedtypeguid'",
                "INSERT INTO [AttributeQualifier] ( [IsSystem], [AttributeId], [Key], [Value], [Guid] ) VALUES ( 0, 1, 'definedtypeguid', 'abc', NEWID() )",
                "DELETE FROM [AttributeQualifier] WHERE [Key] = 'definedtypeguid'",
                "UPDATE [AttributeQualifier] SET [Value] = 'definedtype' WHERE [Key] = 'definedtypeguid'",
                "UPDATE [AttributeQualifier] SET [Key] = 'otherkey' WHERE [Key] = 'definedtypeguid'",
                "UPDATE [AttributeValue] SET [Value] = 'definedtype' WHERE [Value] = 'definedtypeguid'",
                "UPDATE [Attribute] SET [Name] = 'Foo' WHERE [Id] = 1",
                "/* UPDATE [aq] SET [key] = 'definedtype' FROM [AttributeQualifier] [aq] WHERE [aq].[key] = 'definedtypeguid' */ SELECT 1",
                "INSERT INTO [HtmlContent] ( [Content] ) VALUES ( 'UPDATE [aq] SET [key] = ''definedtype'' FROM [AttributeQualifier] [aq] WHERE [aq].[key] = ''definedtypeguid''' )"
            };

            foreach ( var sql in unrelatedStatements )
            {
                Assert.AreEqual( sql, Migration.GuardDefinedTypeGuidQualifierUpdate( sql ), $"Unexpected rewrite for SQL: {sql}" );
            }
        }

        [TestMethod]
        public void GuardDefinedTypeGuidQualifierUpdate_WhereWithCaseAndOptionHint_InsertsGuardBeforeOption()
        {
            const string sql = @"
                UPDATE [aq]
                SET [Key] = 'definedtype',
                    [Value] = CASE WHEN [dt].[Id] IS NOT NULL THEN CAST( [dt].[Id] AS varchar(5) ) ELSE [aq].[Value] END
                FROM [AttributeQualifier] [aq]
                INNER JOIN [DefinedType] [dt] ON CAST( [dt].[Guid] AS varchar(50) ) = [aq].[Value]
                WHERE [aq].[Key] = 'definedtypeguid'
                OPTION ( RECOMPILE )";

            var result = Migration.GuardDefinedTypeGuidQualifierUpdate( sql );

            const string expected = @"
                UPDATE [aq]
                SET [Key] = 'definedtype',
                    [Value] = CASE WHEN [dt].[Id] IS NOT NULL THEN CAST( [dt].[Id] AS varchar(5) ) ELSE [aq].[Value] END
                FROM [AttributeQualifier] [aq]
                INNER JOIN [DefinedType] [dt] ON CAST( [dt].[Guid] AS varchar(50) ) = [aq].[Value]
                WHERE [aq].[Key] = 'definedtypeguid' AND NOT EXISTS ( SELECT 1 FROM [dbo].[AttributeQualifier] [existing_aq] WHERE [existing_aq].[AttributeId] = [aq].[AttributeId] AND [existing_aq].[Key] = 'definedtype' )
                OPTION ( RECOMPILE )";

            Assert.AreEqual( expected, result );
        }

        [TestMethod]
        public void GuardDefinedTypeGuidQualifierUpdate_WhereWithTopLevelOr_WrapsExistingPredicateInParensBeforeGuard()
        {
            const string sql = @"
                UPDATE [aq]
                SET [Key] = 'definedtype'
                FROM [AttributeQualifier] [aq]
                WHERE [aq].[Key] = 'definedtypeguid' OR [aq].[Key] = 'definedtypeguid'";

            var result = Migration.GuardDefinedTypeGuidQualifierUpdate( sql );

            const string expected = @"
                UPDATE [aq]
                SET [Key] = 'definedtype'
                FROM [AttributeQualifier] [aq]
                WHERE ( [aq].[Key] = 'definedtypeguid' OR [aq].[Key] = 'definedtypeguid' ) AND NOT EXISTS ( SELECT 1 FROM [dbo].[AttributeQualifier] [existing_aq] WHERE [existing_aq].[AttributeId] = [aq].[AttributeId] AND [existing_aq].[Key] = 'definedtype' )";

            Assert.AreEqual( expected, result );
        }

        [TestMethod]
        public void GuardDefinedTypeGuidQualifierUpdate_MultipleMatchingUpdatesInOneBatch_GuardsEachUsingItsOwnAlias()
        {
            const string sql = @"
                UPDATE [aq1] SET [Key] = 'definedtype'
                FROM [AttributeQualifier] [aq1]
                WHERE [aq1].[Key] = 'definedtypeguid';

                UPDATE aq2 SET [Key] = 'definedtype'
                FROM [AttributeQualifier] aq2
                WHERE aq2.[Key] = 'definedtypeguid';";

            var result = Migration.GuardDefinedTypeGuidQualifierUpdate( sql );

            const string expected = @"
                UPDATE [aq1] SET [Key] = 'definedtype'
                FROM [AttributeQualifier] [aq1]
                WHERE [aq1].[Key] = 'definedtypeguid' AND NOT EXISTS ( SELECT 1 FROM [dbo].[AttributeQualifier] [existing_aq] WHERE [existing_aq].[AttributeId] = [aq1].[AttributeId] AND [existing_aq].[Key] = 'definedtype' );

                UPDATE aq2 SET [Key] = 'definedtype'
                FROM [AttributeQualifier] aq2
                WHERE aq2.[Key] = 'definedtypeguid' AND NOT EXISTS ( SELECT 1 FROM [dbo].[AttributeQualifier] [existing_aq] WHERE [existing_aq].[AttributeId] = aq2.[AttributeId] AND [existing_aq].[Key] = 'definedtype' );";

            Assert.AreEqual( expected, result );
        }

        [TestMethod]
        public void GuardDefinedTypeGuidQualifierUpdate_NullOrEmpty_ReturnsUnchanged()
        {
            Assert.IsNull( Migration.GuardDefinedTypeGuidQualifierUpdate( null ) );
            Assert.AreEqual( string.Empty, Migration.GuardDefinedTypeGuidQualifierUpdate( string.Empty ) );
            Assert.AreEqual( "   \r\n\t  ", Migration.GuardDefinedTypeGuidQualifierUpdate( "   \r\n\t  " ) );
        }

        #endregion
    }
}
