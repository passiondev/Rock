"""PTP-20527: Keep Obsidian Person columns readable while honoring pixel widths."""

import re
import unittest

import pipeline_harness as harness


REPO_ROOT = harness.REPO_ROOT
THEME = REPO_ROOT / "Rock.Frontend.Styles" / "src" / "themes" / "RockNextGen" / "Styles" / "theme.scss"
CORE = REPO_ROOT / "Rock.Frontend.Styles" / "src" / "styles" / "styles-v2" / "core.scss"
GRID_SCSS = REPO_ROOT / "Rock.Frontend.Styles" / "src" / "styles" / "styles-v2" / "rock-components" / "_grid-obsidian.scss"
PERSON = REPO_ROOT / "Rock.JavaScript.Obsidian" / "Framework" / "Controls" / "Grid" / "Columns" / "personColumn.partial.ts"
HEADER = REPO_ROOT / "Rock.JavaScript.Obsidian" / "Framework" / "Controls" / "Grid" / "columnHeaderCell.partial.obs"
CELL = REPO_ROOT / "Rock.JavaScript.Obsidian" / "Framework" / "Controls" / "Grid" / "dataCell.partial.obs"
GRID_TS = REPO_ROOT / "Rock.JavaScript.Obsidian" / "Framework" / "Core" / "Controls" / "grid.ts"


def _source(path):
    return re.sub(r"//[^\n]*|/\*.*?\*/|<!--.*?-->", "", path.read_text(encoding="utf-8"), flags=re.S)


class PersonColumnMinWidthTests(unittest.TestCase):
    def test_rock_next_gen_imports_grid_styles(self):
        self.assertRegex(_source(THEME), r"""@import\s+["']\.\./\.\./\.\./Styles/styles-v2/core\.css["']\s*;""")
        self.assertRegex(_source(CORE), r"""@import\s+["']rock-components/grid-obsidian["']\s*;""")

    def test_person_and_base_minimum_widths(self):
        scss = _source(GRID_SCSS)
        rules = [
            ({" ".join(item.split()) for item in group.split(",")}, body)
            for group, body in re.findall(r"([^{};]+)\{([^{}]*)\}", scss)
        ]

        for selectors, width in (
            ({".grid-obsidian .grid-column-header-person", ".grid-obsidian .grid-cell-person"}, 220),
            ({".grid-column-header"}, 120),
            ({".grid-cell"}, 120),
        ):
            with self.subTest(selectors=selectors):
                matched = [body for group_set, body in rules if group_set == selectors]
                self.assertTrue(matched, f"Missing grid rule for {selectors}")
                self.assertTrue(
                    any(re.search(rf"(?:^|;)\s*min-width\s*:\s*{width}px\s*;", body) for body in matched),
                    f"Missing min-width: {width}px in rule for {selectors}",
                )

        for group_set, body in rules:
            if any("grid-column-header-person" in sel or "grid-cell-person" in sel for sel in group_set):
                self.assertNotRegex(
                    body,
                    r"(?i)!\s*important",
                    "Person column rules must not use !important so explicit px widths stay intact",
                )
                for min_w in re.findall(r"(?:^|;)\s*min-width\s*:\s*([^;]+);", body):
                    self.assertEqual(
                        min_w.strip(),
                        "220px",
                        f"Unexpected Person column min-width override: {min_w!r}",
                    )

    def test_person_column_type(self):
        self.assertRegex(_source(PERSON), r'\bcolumnType\s*:\s*\{[^{}]*\bdefault\s*:\s*"person"')

    def test_header_and_cell_bind_column_type_and_styles(self):
        for path, base, style in (
            (HEADER, "grid-column-header", "additionalHeaderStyle"),
            (CELL, "grid-cell", "additionalCellStyles"),
        ):
            with self.subTest(path=path):
                source = _source(path)
                tag = re.search(rf'<div\b[^>]*\sclass="{base}"[^>]*>', source)
                self.assertIsNotNone(tag)
                self.assertRegex(tag.group(), r':class="[^"]*\bcolumnTypeClass\b[^"]*"')
                self.assertIn(f':style="{style}"', tag.group())
                self.assertIn(f'`{base}-${{props.column.columnType}}`', source)

    def test_explicit_pixel_width_unsets_minimum(self):
        function = re.search(r"(?ms)^export function getColumnStyles\(.*?^}", _source(GRID_TS))
        self.assertIsNotNone(function)
        self.assertRegex(
            function.group(),
            r'if\s*\(\s*column\.width\.unitType\s*===\s*"px"\s*\)\s*\{'
            r'(?:[^{}]|\$\{[^{}]*\})*?\bstyles\.minWidth\s*=\s*["\'`]unset["\'`]\s*;',
        )
