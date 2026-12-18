"""A bearer token is only as trustworthy as the keys it was checked against.

Until this guard existed, `Rock.Rest/Jwt/JwtHelper.cs` did this when no JSON Web
Token Configuration value was defined:

    var unvalidatedToken = new JwtSecurityToken( jwtString );
    var issurer = unvalidatedToken.Payload?.Iss ...
    OpenIdConfigurationUrl = $"{issurer}.well-known/openid-configuration"

It read the issuer out of a token nobody had verified, downloaded signing keys
from wherever that issuer pointed, and then "validated" the token against them
with issuer and audience checks off. The caller chose their own trust anchor.
Upstream removed the fallback on 2026-10-19 and this fork took that file as is.

The fix is one file. The mistake is a category, and the next instance will not
be in that file. Every form of it has to do one of two things, and both are
visible in source text:

1. Read claims from a token that has not been validated. `new JwtSecurityToken(
   text )`, `ReadJwtToken`, `ReadToken` and `new JsonWebToken( text )` all parse
   without checking a signature. Anything decided from what they return is
   decided by the caller.

2. Switch a validation check off outright. `ValidateIssuerSigningKey = false`,
   `RequireSignedTokens = false`, a `SignatureValidator` delegate and their
   siblings turn `ValidateToken` into a parser.

So this scans every tracked C# source file for both, with no allow list. A file
that genuinely needs one of these (none does today) should be argued for in
review and given a narrower rule here, not a name on a list.

The detector is tested against the original vulnerable lines first. A scan that
finds nothing proves nothing unless the same code is shown to find something.
"""

import pathlib
import re
import subprocess
import unittest


REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]

# Everything ASP.NET compiles as C#. Handlers and code-behind matter as much as
# the libraries: RockWeb/Webhooks/*.ashx carry their code inline.
SOURCE_SUFFIXES = (".cs", ".ashx", ".ascx", ".aspx", ".asmx", ".cshtml")

# A constructor or reader that parses a token without validating it. The two
# constructors only count when given a single argument: that overload takes the
# encoded token text, while the longer ones build a new token to be signed.
SINGLE_ARGUMENT_PARSERS = re.compile(r"\bnew\s+(JwtSecurityToken|JsonWebToken)\s*\(")
UNVALIDATED_READERS = re.compile(r"\.\s*(ReadJwtToken|ReadJsonWebToken|ReadToken)\s*\(")

# A TokenValidationParameters check hard-wired off, or the signature check
# replaced. `ValidateIssuer = someVariable` is not matched: JwtHelper turns the
# issuer check on only when an administrator supplied an issuer, and that is a
# configuration decision rather than a missing check.
VALIDATION_SWITCHED_OFF = re.compile(
    r"\b(ValidateIssuerSigningKey|RequireSignedTokens|ValidateLifetime|RequireExpirationTime"
    r"|ValidateIssuer|ValidateAudience)\s*=\s*false\b"
)
SIGNATURE_VALIDATOR_REPLACED = re.compile(r"\bSignatureValidator\s*=(?!=)")

LINE_COMMENT = re.compile(r"(?m)^\s*//.*$")
BLOCK_COMMENT = re.compile(r"/\*.*?\*/", re.DOTALL)


def _without_comments(text):
    """Blank out comments, keeping every newline so line numbers still hold.

    Engineering notes describe the old behaviour in prose and must be free to.
    Only whole-line `//` comments and `/* */` blocks are removed; a trailing
    comment after code stays, which errs toward reporting.
    """

    def blank(match):
        return re.sub(r"[^\n]", " ", match.group(0))

    return LINE_COMMENT.sub(blank, BLOCK_COMMENT.sub(blank, text))


def _has_single_argument(text, open_paren):
    """Whether the call opening at `open_paren` has exactly one argument."""
    depth = 0
    for index in range(open_paren, len(text)):
        character = text[index]
        if character in "([{":
            depth += 1
        elif character in ")]}":
            depth -= 1
            if depth == 0:
                return text[open_paren + 1 : index].strip() != ""
        elif character == "," and depth == 1:
            return False
    return False


def find_violations(text):
    """Every (line number, reason) in one source file's text."""
    code = _without_comments(text)
    found = []

    def line_of(position):
        return code.count("\n", 0, position) + 1

    for match in SINGLE_ARGUMENT_PARSERS.finditer(code):
        if _has_single_argument(code, match.end() - 1):
            found.append((line_of(match.start()), f"new {match.group(1)}( text ) parses a token without validating it"))
    for match in UNVALIDATED_READERS.finditer(code):
        found.append((line_of(match.start()), f"{match.group(1)} parses a token without validating it"))
    for match in VALIDATION_SWITCHED_OFF.finditer(code):
        found.append((line_of(match.start()), f"{match.group(1)} is switched off"))
    for match in SIGNATURE_VALIDATOR_REPLACED.finditer(code):
        found.append((line_of(match.start()), "SignatureValidator replaces the signature check"))

    return sorted(found)


def _tracked_sources():
    """Tracked files only, so build output and restored packages are not scanned."""
    listing = subprocess.run(
        ["git", "ls-files", "-z"], cwd=REPO_ROOT, check=True, capture_output=True
    ).stdout.decode("utf-8")
    return [REPO_ROOT / name for name in listing.split("\0") if name.endswith(SOURCE_SUFFIXES)]


class DetectorTests(unittest.TestCase):
    """The detector against known text, so the tree scan below means something."""

    def test_flags_the_original_issuer_fallback(self):
        vulnerable = (
            "var jwtConfigs = GetJwtConfigs();\n"
            "if ( !jwtConfigs.Any() )\n"
            "{\n"
            "    var unvalidatedToken = new JwtSecurityToken( jwtString );\n"
            "}\n"
        )
        self.assertEqual([4], [line for line, _ in find_violations(vulnerable)])

    def test_flags_each_way_of_reading_an_unvalidated_token(self):
        for line in (
            "var token = new JwtSecurityToken(GetHeader( request ));",
            "var token = new JsonWebToken( text );",
            "var token = handler.ReadJwtToken( text );",
            "var token = handler.ReadToken( text ) as JwtSecurityToken;",
            "var token = handler.ReadJsonWebToken( text );",
        ):
            with self.subTest(line=line):
                self.assertEqual(1, len(find_violations(line)))

    def test_flags_each_validation_check_switched_off(self):
        for line in (
            "ValidateIssuerSigningKey = false,",
            "RequireSignedTokens=false,",
            "ValidateLifetime = false",
            "RequireExpirationTime = false,",
            "ValidateIssuer = false,",
            "ValidateAudience = false,",
            "SignatureValidator = ( token, parameters ) => new JwtSecurityToken( token ),",
        ):
            with self.subTest(line=line):
                self.assertTrue(find_violations(line))

    def test_allows_validated_and_newly_built_tokens(self):
        for line in (
            "var jwtToken = validatedToken as JwtSecurityToken;",
            "var token = new JwtSecurityToken( issuer, audience, claims, notBefore, expires, credentials );",
            "var principal = new JwtSecurityTokenHandler().ValidateToken( jwtString, validationParameters, out var validatedToken );",
            "ValidateIssuer = validateIssuer,",
            "ValidateIssuerSigningKey = true,",
            "if ( parameters.SignatureValidator == null )",
        ):
            with self.subTest(line=line):
                self.assertEqual([], find_violations(line))

    def test_ignores_engineering_notes_but_not_code_after_them(self):
        text = (
            "/*\n"
            "    We used to call new JwtSecurityToken( jwtString ) here.\n"
            "*/\n"
            "// ValidateIssuer = false was the old behaviour.\n"
            "var token = handler.ReadJwtToken( text );\n"
        )
        self.assertEqual([5], [line for line, _ in find_violations(text)])


class TreeTests(unittest.TestCase):
    def test_the_scan_reaches_the_token_handling_code(self):
        # A scan of nothing passes. These two files are where Rock validates
        # bearer tokens today; if neither is found the enumeration is broken.
        names = {path.relative_to(REPO_ROOT).as_posix() for path in _tracked_sources()}
        self.assertIn("Rock.Rest/Jwt/JwtHelper.cs", names)
        self.assertIn("Rock/Security/Authentication/OidcClient.cs", names)
        self.assertGreater(len(names), 5000)

    def test_no_source_file_trusts_an_unvalidated_token(self):
        violations = []
        for path in _tracked_sources():
            text = path.read_text(encoding="utf-8-sig", errors="replace")
            # Cheap pre-check: almost no file mentions any of these names.
            if "Token" not in text and "SignatureValidator" not in text and "Validate" not in text:
                continue
            for line, reason in find_violations(text):
                violations.append(f"{path.relative_to(REPO_ROOT).as_posix()}:{line}: {reason}")

        self.assertEqual(
            [],
            violations,
            "Token contents must only be used after ValidateToken has checked them against "
            "signing keys from administrator configuration. See the note at the top of this file.",
        )


if __name__ == "__main__":
    unittest.main()
