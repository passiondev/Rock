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
using System.Data;
using System.Data.Entity.Migrations.Builders;
using System.Data.Entity.Migrations.Model;
using System.Data.Entity.Migrations.Sql;
using System.Data.Entity.SqlServer;
using System.Data.SqlClient;
using System.Reflection;
using System.Text;

namespace Rock.Plugin
{
    /// <summary>
    /// Class for defining a plugin migration
    /// </summary>
    public abstract class Migration : Rock.Data.IMigration
    {
        /// <summary>
        /// Gets or sets the SQL connection.
        /// </summary>
        /// <value>
        /// The SQL connection.
        /// </value>
        public virtual SqlConnection SqlConnection { get; set; }

        /// <summary>
        /// Gets or sets the SQL transaction.
        /// </summary>
        /// <value>
        /// The SQL transaction.
        /// </value>
        public virtual SqlTransaction SqlTransaction { get; set; }

        /// <summary>
        /// The commands to run to migrate plugin to the specific version
        /// </summary>
        public abstract void Up();

        /// <summary>
        /// The commands to undo a migration from a specific version
        /// </summary>
        public abstract void Down();


        /// <summary>
        /// Gets the rock migration helper.
        /// </summary>
        /// <value>
        /// The rock migration helper.
        /// </value>
        public Rock.Data.MigrationHelper RockMigrationHelper
        {
            get
            {
                if ( _migrationHelper == null )
                {
                    _migrationHelper = new Rock.Data.MigrationHelper( this );
                }
                return _migrationHelper;
            }
        }
        private Rock.Data.MigrationHelper _migrationHelper = null;

        /// <summary>
        /// Executes a sql statement
        /// </summary>
        /// <param name="sql">The SQL.</param>
        public void Sql( string sql )
        {
            sql = GuardDefinedTypeGuidQualifierUpdate( sql );

            if ( SqlConnection != null || SqlTransaction != null )
            {
                using ( SqlCommand sqlCommand = new SqlCommand( sql, SqlConnection, SqlTransaction ) )
                {
                    sqlCommand.CommandType = CommandType.Text;
                    sqlCommand.ExecuteNonQuery();
                }
            }
            else
            {
                throw new NullReferenceException( "The Plugin Migration requires valid SqlConnection and SqlTransaction values when executing SQL" );
            }
        }

        /// <summary>
        /// Guards unscoped <c>AttributeQualifier</c> updates emitted by Rock's Plugin Migration Generator
        /// that convert <c>[Key] = 'definedtypeguid'</c> to <c>[Key] = 'definedtype'</c>.
        /// Without a <c>NOT EXISTS</c> check, any orphaned <c>definedtypeguid</c> row belonging to an
        /// attribute that already has a <c>definedtype</c> qualifier causes SQL Error 2601 on unique index
        /// <c>IX_AttributeIdKey</c> and aborts plugin migration startup.
        /// </summary>
        /// <param name="sql">The SQL batch passed to <see cref="Sql(string)"/>.</param>
        /// <returns>
        /// The guarded SQL batch when an unguarded <c>definedtypeguid</c> qualifier update is detected;
        /// otherwise the original <paramref name="sql"/> unchanged.
        /// </returns>
        internal static string GuardDefinedTypeGuidQualifierUpdate( string sql )
        {
            if ( string.IsNullOrWhiteSpace( sql )
                || sql.IndexOf( "definedtypeguid", StringComparison.OrdinalIgnoreCase ) < 0
                || sql.IndexOf( "AttributeQualifier", StringComparison.OrdinalIgnoreCase ) < 0 )
            {
                return sql;
            }

            var tokens = TokenizeSql( sql );
            if ( tokens.Count == 0 )
            {
                return sql;
            }

            List<SqlRewriteEdit> edits = null;
            int parenDepth = 0;

            for ( int i = 0; i < tokens.Count; i++ )
            {
                if ( tokens[i].IsSymbol( "(" ) )
                {
                    parenDepth++;
                    continue;
                }

                if ( tokens[i].IsSymbol( ")" ) )
                {
                    if ( parenDepth > 0 )
                    {
                        parenDepth--;
                    }
                    continue;
                }

                if ( parenDepth != 0 || !tokens[i].IsKeyword( "UPDATE" ) )
                {
                    continue;
                }

                // Skip DDL / trigger keywords such as "ON UPDATE CASCADE" or "AFTER UPDATE".
                if ( i > 0 && ( tokens[i - 1].IsKeyword( "ON" ) || tokens[i - 1].IsKeyword( "FOR" ) || tokens[i - 1].IsKeyword( "AFTER" ) || tokens[i - 1].IsKeyword( "OF" ) ) )
                {
                    continue;
                }

                int cursor = i + 1;

                // Skip optional TOP (...) or TOP <n> [PERCENT].
                if ( cursor < tokens.Count && tokens[cursor].IsKeyword( "TOP" ) )
                {
                    cursor++;
                    if ( cursor < tokens.Count && tokens[cursor].IsSymbol( "(" ) )
                    {
                        cursor = SkipParenthesizedGroup( tokens, cursor );
                    }
                    else if ( cursor < tokens.Count )
                    {
                        cursor++;
                    }

                    if ( cursor < tokens.Count && tokens[cursor].IsKeyword( "PERCENT" ) )
                    {
                        cursor++;
                    }
                }

                // Parse UPDATE target ([aq], aq, [AttributeQualifier], [dbo].[AttributeQualifier], etc.).
                if ( cursor >= tokens.Count || !tokens[cursor].IsIdentifier )
                {
                    continue;
                }

                int targetStartToken = cursor;
                int targetEndToken = ReadMultipartIdentifierEnd( tokens, cursor );
                string targetSql = sql.Substring(
                    tokens[targetStartToken].StartIndex,
                    tokens[targetEndToken].EndIndex - tokens[targetStartToken].StartIndex );
                string targetLastName = tokens[targetEndToken].Value;

                cursor = targetEndToken + 1;

                // Skip optional table hint: WITH ( ... ).
                if ( cursor + 1 < tokens.Count && tokens[cursor].IsKeyword( "WITH" ) && tokens[cursor + 1].IsSymbol( "(" ) )
                {
                    cursor = SkipParenthesizedGroup( tokens, cursor + 1 );
                }

                if ( cursor >= tokens.Count || !tokens[cursor].IsKeyword( "SET" ) )
                {
                    continue;
                }

                int setStart = cursor + 1;
                int fromIndex = -1;
                int whereIndex = -1;
                int whereEndExclusive = -1;
                int localParen = 0;
                int caseDepth = 0;
                int j;

                for ( j = setStart; j < tokens.Count; j++ )
                {
                    if ( tokens[j].IsSymbol( "(" ) )
                    {
                        localParen++;
                        continue;
                    }

                    if ( tokens[j].IsSymbol( ")" ) )
                    {
                        if ( localParen == 0 )
                        {
                            break;
                        }
                        localParen--;
                        continue;
                    }

                    if ( localParen > 0 )
                    {
                        continue;
                    }

                    if ( tokens[j].IsKeyword( "CASE" ) )
                    {
                        caseDepth++;
                        continue;
                    }

                    if ( tokens[j].IsKeyword( "END" ) )
                    {
                        if ( caseDepth > 0 )
                        {
                            caseDepth--;
                            continue;
                        }
                        break;
                    }

                    if ( tokens[j].IsKeyword( "ELSE" ) )
                    {
                        if ( caseDepth > 0 )
                        {
                            continue;
                        }
                        break;
                    }

                    if ( tokens[j].IsSymbol( ";" ) )
                    {
                        break;
                    }

                    if ( caseDepth > 0 )
                    {
                        continue;
                    }

                    if ( fromIndex < 0 && whereIndex < 0 && tokens[j].IsKeyword( "FROM" ) )
                    {
                        fromIndex = j;
                        continue;
                    }

                    if ( whereIndex < 0 && tokens[j].IsKeyword( "WHERE" ) )
                    {
                        whereIndex = j;
                        continue;
                    }

                    if ( whereIndex >= 0 && ( tokens[j].IsKeyword( "OPTION" ) || tokens[j].IsKeyword( "WITH" ) ) )
                    {
                        whereEndExclusive = j;
                        break;
                    }

                    if ( IsStatementBoundaryKeyword( tokens[j] ) )
                    {
                        break;
                    }
                }

                if ( whereEndExclusive < 0 )
                {
                    whereEndExclusive = j;
                }

                // Advance outer scan past this UPDATE statement while still inspecting token j itself.
                i = j - 1;

                if ( whereIndex < 0 || whereEndExclusive <= whereIndex + 1 )
                {
                    continue;
                }

                int setEndExclusive = fromIndex >= 0 ? fromIndex : whereIndex;

                // Verify SET clause assigns [Key] = 'definedtype'.
                if ( !SetClauseAssignsKeyToDefinedType( tokens, setStart, setEndExclusive ) )
                {
                    continue;
                }

                // Verify target references AttributeQualifier and resolve the exact correlation alias/name.
                string correlationTarget = ResolveAttributeQualifierTarget( sql, tokens, targetSql, targetLastName, fromIndex, whereIndex );
                if ( correlationTarget == null )
                {
                    continue;
                }

                // Verify WHERE clause filters on 'definedtypeguid' and does not already guard AttributeQualifier with NOT EXISTS.
                bool hasTopLevelOr;
                if ( !WhereClauseNeedsDefinedTypeGuard( tokens, whereIndex + 1, whereEndExclusive, out hasTopLevelOr ) )
                {
                    continue;
                }

                string subqueryAlias = string.Equals( targetLastName, "existing_aq", StringComparison.OrdinalIgnoreCase )
                    ? "[existing_aq_guard]"
                    : "[existing_aq]";

                string guardClause = $" AND NOT EXISTS ( SELECT 1 FROM [dbo].[AttributeQualifier] {subqueryAlias} WHERE {subqueryAlias}.[AttributeId] = {correlationTarget}.[AttributeId] AND {subqueryAlias}.[Key] = 'definedtype' )";

                if ( edits == null )
                {
                    edits = new List<SqlRewriteEdit>();
                }

                edits.Add( new SqlRewriteEdit(
                    tokens[whereIndex + 1].StartIndex,
                    tokens[whereEndExclusive - 1].EndIndex,
                    hasTopLevelOr,
                    guardClause ) );
            }

            if ( edits == null || edits.Count == 0 )
            {
                return sql;
            }

            var rewritten = new StringBuilder( sql.Length + ( edits.Count * 160 ) );
            int lastCopied = 0;

            foreach ( var edit in edits )
            {
                if ( edit.WrapWhereInParens )
                {
                    rewritten.Append( sql, lastCopied, edit.WhereFirstTokenStart - lastCopied );
                    rewritten.Append( "( " );
                    rewritten.Append( sql, edit.WhereFirstTokenStart, edit.WhereLastTokenEnd - edit.WhereFirstTokenStart );
                    rewritten.Append( " )" );
                }
                else
                {
                    rewritten.Append( sql, lastCopied, edit.WhereLastTokenEnd - lastCopied );
                }

                rewritten.Append( edit.GuardClause );
                lastCopied = edit.WhereLastTokenEnd;
            }

            rewritten.Append( sql, lastCopied, sql.Length - lastCopied );
            return rewritten.ToString();
        }

        private enum SqlTokenKind
        {
            Word,
            BracketedIdentifier,
            QuotedIdentifier,
            StringLiteral,
            Symbol
        }

        private struct SqlToken
        {
            public SqlTokenKind Kind { get; }
            public int StartIndex { get; }
            public int EndIndex { get; }
            public string Value { get; }

            public SqlToken( SqlTokenKind kind, int startIndex, int endIndex, string value )
            {
                Kind = kind;
                StartIndex = startIndex;
                EndIndex = endIndex;
                Value = value;
            }

            public bool IsIdentifier => Kind == SqlTokenKind.Word || Kind == SqlTokenKind.BracketedIdentifier || Kind == SqlTokenKind.QuotedIdentifier;

            public bool IsKeyword( string keyword ) => Kind == SqlTokenKind.Word && string.Equals( Value, keyword, StringComparison.OrdinalIgnoreCase );

            public bool IsSymbol( string symbol ) => Kind == SqlTokenKind.Symbol && string.Equals( Value, symbol, StringComparison.Ordinal );

            public bool IdentifierEquals( string identifier ) => IsIdentifier && string.Equals( Value, identifier, StringComparison.OrdinalIgnoreCase );
        }

        private struct SqlRewriteEdit
        {
            public int WhereFirstTokenStart { get; }
            public int WhereLastTokenEnd { get; }
            public bool WrapWhereInParens { get; }
            public string GuardClause { get; }

            public SqlRewriteEdit( int whereFirstTokenStart, int whereLastTokenEnd, bool wrapWhereInParens, string guardClause )
            {
                WhereFirstTokenStart = whereFirstTokenStart;
                WhereLastTokenEnd = whereLastTokenEnd;
                WrapWhereInParens = wrapWhereInParens;
                GuardClause = guardClause;
            }
        }

        private static List<SqlToken> TokenizeSql( string sql )
        {
            var tokens = new List<SqlToken>();
            int length = sql.Length;
            int i = 0;

            while ( i < length )
            {
                char c = sql[i];

                if ( char.IsWhiteSpace( c ) )
                {
                    i++;
                    continue;
                }

                // Single-line comment: -- ...
                if ( c == '-' && i + 1 < length && sql[i + 1] == '-' )
                {
                    i += 2;
                    while ( i < length && sql[i] != '\n' )
                    {
                        i++;
                    }
                    continue;
                }

                // Block comment: /* ... */ (supports T-SQL nesting)
                if ( c == '/' && i + 1 < length && sql[i + 1] == '*' )
                {
                    int depth = 1;
                    i += 2;
                    while ( i < length && depth > 0 )
                    {
                        if ( sql[i] == '/' && i + 1 < length && sql[i + 1] == '*' )
                        {
                            depth++;
                            i += 2;
                        }
                        else if ( sql[i] == '*' && i + 1 < length && sql[i + 1] == '/' )
                        {
                            depth--;
                            i += 2;
                        }
                        else
                        {
                            i++;
                        }
                    }
                    continue;
                }

                // String literal: '...' or N'...'
                if ( c == '\'' || ( ( c == 'N' || c == 'n' ) && i + 1 < length && sql[i + 1] == '\'' ) )
                {
                    int start = i;
                    if ( c != '\'' )
                    {
                        i++;
                    }
                    i++; // Opening quote

                    var sb = new StringBuilder();
                    while ( i < length )
                    {
                        if ( sql[i] == '\'' )
                        {
                            if ( i + 1 < length && sql[i + 1] == '\'' )
                            {
                                sb.Append( '\'' );
                                i += 2;
                            }
                            else
                            {
                                i++; // Closing quote
                                break;
                            }
                        }
                        else
                        {
                            sb.Append( sql[i] );
                            i++;
                        }
                    }

                    tokens.Add( new SqlToken( SqlTokenKind.StringLiteral, start, i, sb.ToString() ) );
                    continue;
                }

                // Bracketed identifier: [...]
                if ( c == '[' )
                {
                    int start = i;
                    i++;
                    var sb = new StringBuilder();
                    while ( i < length )
                    {
                        if ( sql[i] == ']' )
                        {
                            if ( i + 1 < length && sql[i + 1] == ']' )
                            {
                                sb.Append( ']' );
                                i += 2;
                            }
                            else
                            {
                                i++;
                                break;
                            }
                        }
                        else
                        {
                            sb.Append( sql[i] );
                            i++;
                        }
                    }

                    tokens.Add( new SqlToken( SqlTokenKind.BracketedIdentifier, start, i, sb.ToString() ) );
                    continue;
                }

                // Double-quoted identifier: "..."
                if ( c == '"' )
                {
                    int start = i;
                    i++;
                    var sb = new StringBuilder();
                    while ( i < length )
                    {
                        if ( sql[i] == '"' )
                        {
                            if ( i + 1 < length && sql[i + 1] == '"' )
                            {
                                sb.Append( '"' );
                                i += 2;
                            }
                            else
                            {
                                i++;
                                break;
                            }
                        }
                        else
                        {
                            sb.Append( sql[i] );
                            i++;
                        }
                    }

                    tokens.Add( new SqlToken( SqlTokenKind.QuotedIdentifier, start, i, sb.ToString() ) );
                    continue;
                }

                // Unbracketed word (keyword or identifier)
                if ( char.IsLetter( c ) || c == '_' || c == '@' || c == '#' )
                {
                    int start = i;
                    i++;
                    while ( i < length && ( char.IsLetterOrDigit( sql[i] ) || sql[i] == '_' || sql[i] == '@' || sql[i] == '#' || sql[i] == '$' ) )
                    {
                        i++;
                    }

                    tokens.Add( new SqlToken( SqlTokenKind.Word, start, i, sql.Substring( start, i - start ) ) );
                    continue;
                }

                tokens.Add( new SqlToken( SqlTokenKind.Symbol, i, i + 1, sql.Substring( i, 1 ) ) );
                i++;
            }

            return tokens;
        }

        private static int ReadMultipartIdentifierEnd( List<SqlToken> tokens, int startIndex )
        {
            int end = startIndex;
            while ( end + 2 < tokens.Count && tokens[end + 1].IsSymbol( "." ) && tokens[end + 2].IsIdentifier )
            {
                end += 2;
            }
            return end;
        }

        private static int SkipParenthesizedGroup( List<SqlToken> tokens, int openParenIndex )
        {
            int depth = 0;
            int i = openParenIndex;
            while ( i < tokens.Count )
            {
                if ( tokens[i].IsSymbol( "(" ) )
                {
                    depth++;
                }
                else if ( tokens[i].IsSymbol( ")" ) )
                {
                    depth--;
                    if ( depth == 0 )
                    {
                        return i + 1;
                    }
                }
                i++;
            }
            return tokens.Count;
        }

        private static bool SetClauseAssignsKeyToDefinedType( List<SqlToken> tokens, int setStart, int setEndExclusive )
        {
            int parenDepth = 0;
            for ( int i = setStart; i < setEndExclusive; i++ )
            {
                if ( tokens[i].IsSymbol( "(" ) )
                {
                    parenDepth++;
                    continue;
                }

                if ( tokens[i].IsSymbol( ")" ) )
                {
                    if ( parenDepth > 0 )
                    {
                        parenDepth--;
                    }
                    continue;
                }

                if ( parenDepth != 0 )
                {
                    continue;
                }

                if ( i + 2 < setEndExclusive
                    && tokens[i].IdentifierEquals( "key" )
                    && ( i == setStart || tokens[i - 1].IsSymbol( "," ) || tokens[i - 1].IsSymbol( "." ) )
                    && tokens[i + 1].IsSymbol( "=" )
                    && tokens[i + 2].Kind == SqlTokenKind.StringLiteral
                    && string.Equals( tokens[i + 2].Value, "definedtype", StringComparison.OrdinalIgnoreCase ) )
                {
                    return true;
                }
            }

            return false;
        }

        private static string ResolveAttributeQualifierTarget( string sql, List<SqlToken> tokens, string targetSql, string targetLastName, int fromIndex, int whereIndex )
        {
            bool targetIsTableName = string.Equals( targetLastName, "AttributeQualifier", StringComparison.OrdinalIgnoreCase );

            if ( fromIndex < 0 )
            {
                return targetIsTableName ? targetSql : null;
            }

            int parenDepth = 0;
            for ( int i = fromIndex; i < whereIndex; i++ )
            {
                if ( tokens[i].IsSymbol( "(" ) )
                {
                    parenDepth++;
                    continue;
                }

                if ( tokens[i].IsSymbol( ")" ) )
                {
                    if ( parenDepth > 0 )
                    {
                        parenDepth--;
                    }
                    continue;
                }

                if ( parenDepth != 0 )
                {
                    continue;
                }

                if ( !( tokens[i].IsKeyword( "FROM" ) || tokens[i].IsKeyword( "JOIN" ) || tokens[i].IsSymbol( "," ) ) )
                {
                    continue;
                }

                int tableStart = i + 1;
                if ( tableStart >= whereIndex || !tokens[tableStart].IsIdentifier )
                {
                    continue;
                }

                int tableEnd = ReadMultipartIdentifierEnd( tokens, tableStart );
                if ( !tokens[tableEnd].IdentifierEquals( "AttributeQualifier" ) )
                {
                    continue;
                }

                int aliasIndex = tableEnd + 1;
                bool explicitAs = false;
                if ( aliasIndex < whereIndex && tokens[aliasIndex].IsKeyword( "AS" ) )
                {
                    explicitAs = true;
                    aliasIndex++;
                }

                bool hasAlias = aliasIndex < whereIndex
                    && tokens[aliasIndex].IsIdentifier
                    && ( explicitAs || tokens[aliasIndex].Kind != SqlTokenKind.Word || !IsNonAliasKeyword( tokens[aliasIndex].Value ) );

                if ( hasAlias )
                {
                    if ( string.Equals( targetLastName, tokens[aliasIndex].Value, StringComparison.OrdinalIgnoreCase ) )
                    {
                        return targetSql;
                    }

                    if ( targetIsTableName )
                    {
                        return sql.Substring( tokens[aliasIndex].StartIndex, tokens[aliasIndex].EndIndex - tokens[aliasIndex].StartIndex );
                    }
                }
                else if ( targetIsTableName )
                {
                    return targetSql;
                }
            }

            return null;
        }

        private static bool WhereClauseNeedsDefinedTypeGuard( List<SqlToken> tokens, int whereStart, int whereEndExclusive, out bool hasTopLevelOr )
        {
            hasTopLevelOr = false;
            bool hasKeyIdentifier = false;
            bool hasDefinedTypeGuidLiteral = false;
            int parenDepth = 0;
            int caseDepth = 0;

            for ( int i = whereStart; i < whereEndExclusive; i++ )
            {
                if ( tokens[i].IsSymbol( "(" ) )
                {
                    parenDepth++;
                    continue;
                }

                if ( tokens[i].IsSymbol( ")" ) )
                {
                    if ( parenDepth > 0 )
                    {
                        parenDepth--;
                    }
                    continue;
                }

                if ( tokens[i].IsKeyword( "CASE" ) )
                {
                    caseDepth++;
                    continue;
                }

                if ( tokens[i].IsKeyword( "END" ) && caseDepth > 0 )
                {
                    caseDepth--;
                    continue;
                }

                if ( parenDepth == 0 && caseDepth == 0 && tokens[i].IsKeyword( "OR" ) )
                {
                    hasTopLevelOr = true;
                }

                // Check for an existing NOT EXISTS ( ... AttributeQualifier ... ) guard.
                if ( i + 2 < whereEndExclusive
                    && tokens[i].IsKeyword( "NOT" )
                    && tokens[i + 1].IsKeyword( "EXISTS" )
                    && tokens[i + 2].IsSymbol( "(" ) )
                {
                    int groupEnd = SkipParenthesizedGroup( tokens, i + 2 );
                    int scanLimit = Math.Min( groupEnd, whereEndExclusive );
                    for ( int k = i + 3; k < scanLimit; k++ )
                    {
                        if ( tokens[k].IdentifierEquals( "AttributeQualifier" ) )
                        {
                            return false;
                        }
                    }

                    i = scanLimit - 1;
                    continue;
                }

                if ( tokens[i].IdentifierEquals( "key" ) )
                {
                    hasKeyIdentifier = true;
                }
                else if ( tokens[i].Kind == SqlTokenKind.StringLiteral
                    && string.Equals( tokens[i].Value, "definedtypeguid", StringComparison.OrdinalIgnoreCase ) )
                {
                    hasDefinedTypeGuidLiteral = true;
                }
            }

            return hasKeyIdentifier && hasDefinedTypeGuidLiteral;
        }

        private static readonly HashSet<string> StatementBoundaryKeywords = new HashSet<string>( StringComparer.OrdinalIgnoreCase )
        {
            "UPDATE", "INSERT", "DELETE", "MERGE", "SELECT", "DECLARE", "SET", "IF", "BEGIN",
            "EXEC", "EXECUTE", "GO", "CREATE", "ALTER", "DROP", "PRINT", "RETURN", "TRUNCATE",
            "WHILE", "COMMIT", "ROLLBACK", "RAISERROR", "THROW", "USE", "WAITFOR"
        };

        private static readonly HashSet<string> NonAliasKeywords = new HashSet<string>( StringComparer.OrdinalIgnoreCase )
        {
            "INNER", "LEFT", "RIGHT", "FULL", "CROSS", "OUTER", "JOIN", "ON", "WHERE", "WITH",
            "SET", "OPTION", "ORDER", "GROUP", "HAVING", "UNION", "EXCEPT", "INTERSECT", "APPLY",
            "PIVOT", "UNPIVOT", "TABLESAMPLE", "FOR", "OUTPUT", "INTO", "VALUES", "SELECT",
            "UPDATE", "INSERT", "DELETE", "MERGE", "DECLARE", "IF", "BEGIN", "END", "ELSE", "GO",
            "EXEC", "EXECUTE", "PRINT", "RETURN", "CREATE", "ALTER", "DROP", "COMMIT", "ROLLBACK"
        };

        private static bool IsStatementBoundaryKeyword( SqlToken token )
        {
            return token.Kind == SqlTokenKind.Word && StatementBoundaryKeywords.Contains( token.Value );
        }

        private static bool IsNonAliasKeyword( string word )
        {
            return NonAliasKeywords.Contains( word );
        }

        /// <summary>
        /// Executes a sql statement
        /// </summary>
        /// <param name="sql">The SQL.</param>
        public object SqlScalar( string sql )
        {
            if ( SqlConnection != null || SqlTransaction != null )
            {
                using ( SqlCommand sqlCommand = new SqlCommand( sql, SqlConnection, SqlTransaction ) )
                {
                    sqlCommand.CommandType = CommandType.Text;
                    return sqlCommand.ExecuteScalar();
                }
            }
            else
            {
                throw new NullReferenceException( "The Plugin Migration requires valid SqlConnection and SqlTransaction values when executing SQL" );
            }
        }

        /// <summary>
        ///     Adds an operation to create a new table.  This is a wrapper for the default DBMigration CreateTable.
        /// </summary>
        /// <typeparam name="TColumns"> The columns in this create table operation. You do not need to specify this type, it will be inferred from the columnsAction parameter you supply. </typeparam>
        /// <param name="name"> The name of the table. Schema name is optional, if no schema is specified then dbo is assumed. </param>
        /// <param name="columnsAction"> An action that specifies the columns to be included in the table. i.e. t => new { Id = t.Int(identity: true), Name = t.String() } </param>
        /// <param name="anonymousArguments"> Additional arguments that may be processed by providers. Use anonymous type syntax to specify arguments e.g. 'new { SampleArgument = "MyValue" }'. </param>
        /// <returns> An object that allows further configuration of the table creation operation. </returns>
        [Obsolete( "Use AddTable instead. Operations performed on the TableBuilder object returned from this function have no effect." )]
        [RockObsolete( "1.13" )]
        public TableBuilder<TColumns> CreateTable<TColumns>( string name, Func<ColumnBuilder, TColumns> columnsAction, object anonymousArguments = null )
        {
            DbMigration dbMigration = new DbMigration();
            var table = dbMigration.CreateTable( name, columnsAction, anonymousArguments );
            Sql( dbMigration.GetMigrationSql( SqlConnection ) );
            return table;
        }

        /// <summary>
        /// Adds an operation to create a new table.
        /// </summary>
        /// <typeparam name="TColumns"> The columns in this create table operation. You do not need to specify this type, it will be inferred from the columnsAction parameter you supply. </typeparam>
        /// <param name="name"> The name of the table. Schema name is optional, if no schema is specified then dbo is assumed. </param>
        /// <param name="columnsAction"> An action that specifies the columns to be included in the table. i.e. t => new { Id = t.Int(identity: true), Name = t.String() } </param>
        /// <param name="anonymousArguments"> Additional arguments that may be processed by providers. Use anonymous type syntax to specify arguments e.g. 'new { SampleArgument = "MyValue" }'. </param>
        public void AddTable<TColumns>( string name, Func<ColumnBuilder, TColumns> columnsAction, object anonymousArguments = null )
        {
            var dbMigration = new DbMigration();
            dbMigration.CreateTable( name, columnsAction, anonymousArguments );
            Sql( dbMigration.GetMigrationSql( SqlConnection ) );
        }

        /// <summary>
        ///     Adds an operation to add a column to an existing table.  This is a wrapper for the default DBMigration AddColumn.
        /// </summary>
        /// <param name="table"> The name of the table to add the column to. Schema name is optional, if no schema is specified then dbo is assumed. </param>
        /// <param name="name"> The name of the column to be added. </param>
        /// <param name="columnAction"> An action that specifies the column to be added. i.e. c => c.Int(nullable: false, defaultValue: 3) </param>
        /// <param name="anonymousArguments"> Additional arguments that may be processed by providers. Use anonymous type syntax to specify arguments e.g. 'new { SampleArgument = "MyValue" }'. </param>
        public void AddColumn( string table, string name, Func<ColumnBuilder, ColumnModel> columnAction, object anonymousArguments = null )
        {
            DbMigration dbMigration = new DbMigration();
            dbMigration.AddColumn( table, name, columnAction, anonymousArguments );
            Sql( dbMigration.GetMigrationSql( SqlConnection ) );
        }

        /// <summary>
        /// Adds an operation to create a new primary key.
        /// </summary>
        /// <param name="table">The table that contains the primary key column. Schema name is optional, if no
        ///     schema is specified then dbo is assumed.</param>
        /// <param name="columns">The primary key columns.</param>
        /// <param name="name">The name of the primary key in the database. If no value is supplied a unique
        ///     name will be generated.</param>
        /// <param name="clustered">A value indicating whether or not this is a clustered primary key.</param>
        /// <param name="anonymousArguments">Additional arguments that may be processed by providers. Use anonymous type syntax
        ///     to specify arguments e.g. 'new { SampleArgument = "MyValue" }'.</param>
        public void AddPrimaryKey( string table, string[] columns, string name = null, bool clustered = true, object anonymousArguments = null )
        {
            DbMigration dbMigration = new DbMigration();
            dbMigration.AddPrimaryKey( table, columns, name, clustered, anonymousArguments );
            Sql( dbMigration.GetMigrationSql( SqlConnection ) );
        }

        /// <summary>
        /// Adds an operation to create a new primary key.
        /// </summary>
        /// <param name="table">The table that contains the primary key column. Schema name is optional, if no
        ///     schema is specified then dbo is assumed.</param>
        /// <param name="column">The primary key column.</param>
        /// <param name="name">The name of the primary key in the database. If no value is supplied a unique
        ///     name will be generated.</param>
        /// <param name="clustered">A value indicating whether or not this is a clustered primary key.</param>
        /// <param name="anonymousArguments">Additional arguments that may be processed by providers. Use anonymous type syntax
        ///     to specify arguments e.g. 'new { SampleArgument = "MyValue" }'.</param>
        public void AddPrimaryKey( string table, string column, string name = null, bool clustered = true, object anonymousArguments = null )
        {
            AddPrimaryKey( table, new string[] { column }, name, clustered, anonymousArguments );
        }

        /// <summary>
        /// Adds an operation to create a new foreign key constraint.
        /// attacks etc.
        /// </summary>
        /// <param name="dependentTable">The table that contains the foreign key column. Schema name is optional, if no
        ///     schema is specified then dbo is assumed.</param>
        /// <param name="dependentColumns">The foreign key columns.</param>
        /// <param name="principalTable">The table that contains the column this foreign key references. Schema name is
        ///     optional, if no schema is specified then dbo is assumed.</param>
        /// <param name="principalColumns">The columns this foreign key references. If no value is supplied the primary key
        ///     of the principal table will be referenced.</param>
        /// <param name="cascadeDelete">A value indicating if cascade delete should be configured for the foreign key
        ///     relationship. If no value is supplied, cascade delete will be off.</param>
        /// <param name="name">The name of the foreign key constraint in the database. If no value is supplied
        ///     a unique name will be generated.</param>
        /// <param name="anonymousArguments"> Additional arguments that may be processed by providers. Use anonymous type syntax
        ///     to specify arguments e.g. 'new { SampleArgument = "MyValue" }'.</param>
        public void AddForeignKey( string dependentTable, string[] dependentColumns, string principalTable, string[] principalColumns = null, bool cascadeDelete = false, string name = null, object anonymousArguments = null )
        {
            DbMigration dbMigration = new DbMigration();
            dbMigration.AddForeignKey( dependentTable, dependentColumns, principalTable, principalColumns, cascadeDelete, name, anonymousArguments );
            Sql( dbMigration.GetMigrationSql( SqlConnection ) );
        }

        /// <summary>
        /// Adds an operation to create a new foreign key constraint.
        /// attacks etc.
        /// </summary>
        /// <param name="dependentTable">The table that contains the foreign key column. Schema name is optional, if no
        ///     schema is specified then dbo is assumed.</param>
        /// <param name="dependentColumn">The foreign key column.</param>
        /// <param name="principalTable">The table that contains the column this foreign key references. Schema name is
        ///     optional, if no schema is specified then dbo is assumed.</param>
        /// <param name="principalColumn">The column this foreign key references. If no value is supplied the primary key
        ///     of the principal table will be referenced.</param>
        /// <param name="cascadeDelete">A value indicating if cascade delete should be configured for the foreign key
        ///     relationship. If no value is supplied, cascade delete will be off.</param>
        /// <param name="name">The name of the foreign key constraint in the database. If no value is supplied
        ///     a unique name will be generated.</param>
        /// <param name="anonymousArguments"> Additional arguments that may be processed by providers. Use anonymous type syntax
        ///     to specify arguments e.g. 'new { SampleArgument = "MyValue" }'.</param>
        public void AddForeignKey( string dependentTable, string dependentColumn, string principalTable, string principalColumn = null, bool cascadeDelete = false, string name = null, object anonymousArguments = null )
        {
            AddForeignKey( dependentTable,
                dependentColumn == null ? null : new string[] { dependentColumn },
                principalTable,
                principalColumn == null ? null : new string[] { principalColumn },
                cascadeDelete,
                name,
                anonymousArguments );
        }

        /// <summary>
        /// Adds an operation to create an index.
        /// </summary>
        /// <param name="table">The name of the table to create the index on. Schema name is optional, if no
        ///     schema is specified then dbo is assumed.</param>
        /// <param name="columns">The names of the columns to create the index on.</param>
        /// <param name="unique">A value indicating if this is a unique index. If no value is supplied a non-unique
        ///     index will be created.</param>
        /// <param name="name">The name to use for the index in the database. If no value is supplied a unique
        ///     name will be generated.</param>
        /// <param name="clustered">A value indicating whether or not this is a clustered index.</param>
        /// <param name="anonymousArguments">Additional arguments that may be processed by providers. Use anonymous type syntax
        ///     to specify arguments e.g. 'new { SampleArgument = "MyValue" }'.</param>
        public void AddIndex( string table, string[] columns, bool unique = false, string name = null, bool clustered = false, object anonymousArguments = null )
        {
            DbMigration dbMigration = new DbMigration();
            dbMigration.CreateIndex( table, columns, unique, name, clustered, anonymousArguments );
            Sql( dbMigration.GetMigrationSql( SqlConnection ) );
        }

        /// <summary>
        /// Adds an operation to create an index.
        /// </summary>
        /// <param name="table">The name of the table to create the index on. Schema name is optional, if no
        ///     schema is specified then dbo is assumed.</param>
        /// <param name="column">The name of the column to create the index on.</param>
        /// <param name="unique">A value indicating if this is a unique index. If no value is supplied a non-unique
        ///     index will be created.</param>
        /// <param name="name">The name to use for the index in the database. If no value is supplied a unique
        ///     name will be generated.</param>
        /// <param name="clustered">A value indicating whether or not this is a clustered index.</param>
        /// <param name="anonymousArguments">Additional arguments that may be processed by providers. Use anonymous type syntax
        ///     to specify arguments e.g. 'new { SampleArgument = "MyValue" }'.</param>
        public void AddIndex( string table, string column, bool unique = false, string name = null, bool clustered = false, object anonymousArguments = null )
        {
            AddIndex( table, new string[] { column }, unique, name, clustered, anonymousArguments );
        }

        /// <summary>
        ///     Adds an operation to drop an existing column.  This is a wrapper for the default DBMigration DropColumn.
        /// </summary>
        /// <param name="table"> The name of the table to drop the column from. Schema name is optional, if no schema is specified then dbo is assumed. </param>
        /// <param name="name"> The name of the column to be dropped. </param>
        /// <param name="anonymousArguments"> Additional arguments that may be processed by providers. Use anonymous type syntax to specify arguments e.g. 'new { SampleArgument = "MyValue" }'. </param>
        public void DropColumn( string table, string name, object anonymousArguments = null )
        {
            DbMigration dbMigration = new DbMigration();
            dbMigration.DropColumn( table, name, anonymousArguments );
            Sql( dbMigration.GetMigrationSql( SqlConnection ) );
        }

        /// <summary>
        ///     Adds an operation to drop an index based on its name.  This is a wrapper for the default DBMigration DropIndex.
        /// </summary>
        /// <param name="table"> The name of the table to drop the index from. Schema name is optional, if no schema is specified then dbo is assumed. </param>
        /// <param name="name"> The name of the index to be dropped. </param>
        /// <param name="anonymousArguments"> Additional arguments that may be processed by providers. Use anonymous type syntax to specify arguments e.g. 'new { SampleArgument = "MyValue" }'. </param>
        public void DropIndex( string table, string name, object anonymousArguments = null )
        {
            DbMigration dbMigration = new DbMigration();
            dbMigration.DropIndex( table, name, anonymousArguments );
            Sql( dbMigration.GetMigrationSql( SqlConnection ) );
        }

        /// <summary>
        /// Adds an operation to drop an index based on its name.  This is a wrapper for the default DBMigration DropIndex.
        /// </summary>
        /// <param name="table">The name of the table to drop the index from. Schema name is optional, if no schema is specified then dbo is assumed.</param>
        /// <param name="columns">The columns.</param>
        /// <param name="anonymousArguments">Additional arguments that may be processed by providers. Use anonymous type syntax to specify arguments e.g. 'new { SampleArgument = "MyValue" }'.</param>
        public void DropIndex( string table, string[] columns, object anonymousArguments = null )
        {
            DbMigration dbMigration = new DbMigration();
            dbMigration.DropIndex( table, columns, anonymousArguments );
            Sql( dbMigration.GetMigrationSql( SqlConnection ) );
        }

        /// <summary>
        /// Adds an operation to drop an existing primary key that was created with the default name.
        /// </summary>
        /// <param name="table">The table that contains the primary key column. Schema name is optional, if no schema is specified then dbo is assumed. </param>
        /// <param name="anonymousArguments">Additional arguments that may be processed by providers. Use anonymous type syntax to specify arguments e.g. 'new { SampleArgument = "MyValue" }'. </param>
        public void DropPrimaryKey( string table, object anonymousArguments = null )
        {
            DbMigration dbMigration = new DbMigration();
            dbMigration.DropPrimaryKey( table, anonymousArguments );
            Sql( dbMigration.GetMigrationSql( SqlConnection ) );
        }

        /// <summary>
        /// Adds an operation to drop a foreign key constraint based on the column it targets.
        /// </summary>
        /// <param name="dependentTable">The table that contains the foreign key column. Schema name is optional, if no schema is specified then dbo is assumed.</param>
        /// <param name="dependentColumns">The foreign key columns.</param>
        /// <param name="principalTable">The table that contains the column this foreign key references. Schema name is
        ///     optional, if no schema is specified then dbo is assumed.</param>
        /// <param name="anonymousArguments"> Additional arguments that may be processed by providers. Use anonymous type syntax to specify arguments e.g. 'new { SampleArgument = "MyValue" }'. </param>
        public void DropForeignKey( string dependentTable, string[] dependentColumns, string principalTable, object anonymousArguments = null )
        {
            DbMigration dbMigration = new DbMigration();
            dbMigration.DropForeignKey( dependentTable, dependentColumns, principalTable, anonymousArguments );
            Sql( dbMigration.GetMigrationSql( SqlConnection ) );
        }

        /// <summary>
        /// Adds an operation to drop a foreign key constraint based on the column it targets.
        /// </summary>
        /// <param name="dependentTable">The table that contains the foreign key column. Schema name is optional, if no schema is specified then dbo is assumed.</param>
        /// <param name="dependentColumn">The foreign key column.</param>
        /// <param name="principalTable">The table that contains the column this foreign key references. Schema name is
        ///     optional, if no schema is specified then dbo is assumed.</param>
        /// <param name="anonymousArguments"> Additional arguments that may be processed by providers. Use anonymous type syntax to specify arguments e.g. 'new { SampleArgument = "MyValue" }'. </param>
        public void DropForeignKey( string dependentTable, string dependentColumn, string principalTable, object anonymousArguments = null )
        {
            DropForeignKey( dependentTable, new string[] { dependentColumn }, principalTable, anonymousArguments );
        }

        /// <summary>
        /// Adds an operation to drop an index based on the columns it targets.  This is a wrapper for the default DBMigration DropTable.
        /// </summary>
        /// <param name="name">The name.</param>
        /// <param name="anonymousArguments">Additional arguments that may be processed by providers. Use anonymous type syntax to specify arguments e.g. 'new { SampleArgument = "MyValue" }'.</param>
        public void DropTable( string name, object anonymousArguments = null )
        {
            DbMigration dbMigration = new DbMigration();
            dbMigration.DropTable( name, anonymousArguments );
            Sql( dbMigration.GetMigrationSql( SqlConnection ) );
        }

        /// <summary>
        /// This is a private instance of DBMigration which exposes the base DBMigration methods for plugins to use.
        /// </summary>
        private class DbMigration : System.Data.Entity.Migrations.DbMigration
        {
            public override void Up()
            {
                throw new NotImplementedException();
            }

            /// <summary>
            /// Wrapper for the base CreateTable method to expose it to the parent class.
            /// </summary>
            internal new TableBuilder<TColumns> CreateTable<TColumns>( string name, Func<ColumnBuilder, TColumns> columnsAction, object anonymousArguments = null )
            {
                return base.CreateTable( name, columnsAction, anonymousArguments );
            }

            /// <summary>
            /// Wrapper for the base AddColumn method to expose it to the parent class.
            /// </summary>
            internal new void AddColumn( string table, string name, Func<ColumnBuilder, ColumnModel> columnAction, object anonymousArguments = null )
            {
                base.AddColumn( table, name, columnAction, anonymousArguments );
            }

            /// <summary>
            /// Wrapper for the base AddPrimaryKey method to expose it to the parent class.
            /// </summary>
            internal new void AddPrimaryKey( string table, string[] columns, string name = null, bool clustered = true, object anonymousArguments = null )
            {
                base.AddPrimaryKey( table, columns, name, clustered, anonymousArguments );
            }

            /// <summary>
            /// Wrapper for the base AddForeignKey method to expose it to the parent class.
            /// </summary>
            internal new void AddForeignKey( string dependentTable, string[] dependentColumns, string principalTable, string[] principalColumns = null, bool cascadeDelete = false, string name = null, object anonymousArguments = null )
            {
                base.AddForeignKey( dependentTable, dependentColumns, principalTable, principalColumns, cascadeDelete, name, anonymousArguments );
            }

            /// <summary>
            /// Wrapper for the base CreateIndex method to expose it to the parent class.
            /// </summary>
            internal new void CreateIndex( string table, string[] columns, bool unique = false, string name = null, bool clustered = false, object anonymousArguments = null )
            {
                base.CreateIndex( table, columns, unique, name, clustered, anonymousArguments );
            }

            /// <summary>
            /// Wrapper for the base DropColumn method to expose it to the parent class.
            /// </summary>
            internal new void DropColumn( string table, string name, object anonymousArguments = null )
            {
                base.DropColumn( table, name, anonymousArguments );
            }

            /// <summary>
            /// Wrapper for the base DropPrimaryKey method to expose it to the parent class.
            /// </summary>
            internal new void DropPrimaryKey( string table, object anonymousArguments = null )
            {
                base.DropPrimaryKey( table, anonymousArguments );
            }

            /// <summary>
            /// Wrapper for the base DropForeignKey method to expose it to the parent class.
            /// </summary>
            internal new void DropForeignKey( string dependentTable, string[] dependentColumns, string principalTable, object anonymousArguments = null )
            {
                base.DropForeignKey( dependentTable, dependentColumns, principalTable, anonymousArguments );
            }

            /// <summary>
            /// Wrapper for the base DropIndex method to expose it to the parent class.
            /// </summary>
            internal new void DropIndex( string table, string name, object anonymousArguments = null )
            {
                base.DropIndex( table, name, anonymousArguments );
            }

            /// <summary>
            /// Wrapper for the base DropIndex method to expose it to the parent class.
            /// </summary>
            internal new void DropIndex( string table, string[] columns, object anonymousArguments = null )
            {
                base.DropIndex( table, columns, anonymousArguments );
            }

            /// <summary>
            /// Wrapper for the base DropTable method to expose it to the parent class.
            /// </summary>
            internal new void DropTable( string name, object anonymousArguments = null )
            {
                base.DropTable( name, anonymousArguments );
            }

            /// <summary>
            /// Get the migration operation's Sql.  This iterates through the DbMigrations operations list and pulls out the sql.
            /// </summary>
            /// <param name="sqlConnection">The SqlConnection object from the Plugin Migration class.</param>
            /// <returns>A string containing the SQL generated from the current migration.</returns>
            internal string GetMigrationSql( SqlConnection sqlConnection )
            {
                StringBuilder sql = new StringBuilder();
                var prop = this.GetType().GetProperty( "Operations", BindingFlags.NonPublic | BindingFlags.Instance );
                if ( prop != null )
                {
                    IEnumerable<MigrationOperation> operations = prop.GetValue( this ) as IEnumerable<MigrationOperation>;
                    foreach ( var operation in operations )
                    {
                        if ( operation is AddForeignKeyOperation && ( ( AddForeignKeyOperation ) operation ).PrincipalColumns.Count == 0 )
                        {
                            // In Rock, the principal column should always be the Id.  This isn't always the case . . . .
                            ( ( AddForeignKeyOperation ) operation ).PrincipalColumns.Add( "Id" );
                        }
                    }
                    var generator = new SqlServerMigrationSqlGenerator();
                    var statements = generator.Generate( operations, sqlConnection.ServerVersion.AsInteger() > 10 ? "2008" : "2005" );
                    foreach ( MigrationStatement item in statements )
                    {
                        sql.Append( item.Sql );
                    }
                }
                return sql.ToString();
            }

        }
    }
}