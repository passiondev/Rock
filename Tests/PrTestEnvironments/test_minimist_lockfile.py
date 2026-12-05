"""Regression check for GHSA-xvch-5gv4-984h (minimist prototype pollution)."""
import json
import pathlib
import unittest

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
LOCKFILE = REPO_ROOT / "package-lock.json"
FIXED = (1, 2, 6)
FIXED_INTEGRITY = (
    "sha512-Jsjnk4bw3YJqYzbdyBiNsPWHPfO++UGG749Cxs6peCu5Xg4nrena6OVxOYxrQTqww0Jmwt+Ref8rggumkTLz9Q=="
)


def _parse(version):
    return tuple(int(part) for part in version.split("."))


class MinimistLockfileTests(unittest.TestCase):
    def setUp(self):
        self.lock = json.loads(LOCKFILE.read_text(encoding="utf-8"))

    def test_packages_entry_is_patched(self):
        entry = self.lock["packages"]["node_modules/minimist"]
        self.assertGreaterEqual(_parse(entry["version"]), FIXED)
        self.assertIn(entry["version"], entry["resolved"])
        if entry["version"] == "1.2.6":
            self.assertEqual(entry["integrity"], FIXED_INTEGRITY)

    def test_legacy_dependencies_entry_is_patched(self):
        entry = self.lock["dependencies"]["minimist"]
        self.assertGreaterEqual(_parse(entry["version"]), FIXED)
        self.assertIn(entry["version"], entry["resolved"])

    def test_both_sections_agree(self):
        self.assertEqual(
            self.lock["packages"]["node_modules/minimist"]["version"],
            self.lock["dependencies"]["minimist"]["version"],
        )

    def test_no_nested_vulnerable_copy(self):
        for path, entry in self.lock["packages"].items():
            if path.endswith("node_modules/minimist"):
                self.assertGreaterEqual(_parse(entry["version"]), FIXED, path)

    def test_legitimate_consumers_still_resolve(self):
        self.assertIn("node_modules/minimist-options", self.lock["packages"])
        self.assertEqual(self.lock["packages"]["node_modules/minimist"]["version"].split(".")[0], "1")


if __name__ == "__main__":
    unittest.main()
