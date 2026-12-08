"""Guard every artifact-unpacking deploy script against the UTC -> EST zip shift.

CI builds and repackages RockWeb zips on UTC GitHub runners whose ZIP DOS
headers carry no timezone. Extracting those archives on an Eastern Time Windows
VM shifts every extracted file 4 to 5 hours into the future, which causes Rock's
ObsidianFingerprintManager (`.Where( d => d < now )`) to ignore all newly
deployed Obsidian JS files and leave returning browsers stuck on the previous
deploy's 365-day cached bundle.

This test scans every script under `Deployment/PrTestEnvironments/` that unpacks
a RockWeb artifact via `Expand-ArtifactArchive` and asserts that it immediately
repairs the extracted timestamps with `Repair-ExtractedArtifactTimestamps`.
"""

import unittest

import pipeline_harness as harness


DEPLOY_DIR = harness.REPO_ROOT / "Deployment" / "PrTestEnvironments"


class ArtifactTimestampGuardTests(harness.HarnessAssertions, unittest.TestCase):
    def test_every_script_that_unpacks_an_artifact_repairs_extracted_timestamps(self):
        unpacking_scripts = []
        missing_repair = []

        for script in sorted(DEPLOY_DIR.glob("*.ps1")):
            body = harness.strip_powershell_comments(script.read_text())
            call = "Expand-ArtifactArchive -Path $ArtifactPath -DestinationPath $ExtractPath"
            unpack_pos = body.find(call)
            if unpack_pos == -1:
                continue

            unpacking_scripts.append(script.name)
            repair_call = "Repair-ExtractedArtifactTimestamps -Path $ExtractPath -ArtifactPath $ArtifactPath"
            repair_pos = body.find(repair_call)
            if repair_pos == -1 or repair_pos < unpack_pos:
                missing_repair.append(script.name)

        self.assertNotVacuous(
            unpacking_scripts,
            "no deploy script matched the Expand-ArtifactArchive call; update this guard",
        )
        self.assertEqual(
            [],
            missing_repair,
            "Deploy script(s) unpack a UTC-built artifact without calling "
            "`Repair-ExtractedArtifactTimestamps -Path $ExtractPath -ArtifactPath $ArtifactPath` "
            "afterward, which leaves Obsidian JS files 4-5 hours in the future on Eastern Time VMs: "
            + ", ".join(missing_repair),
        )


if __name__ == "__main__":
    unittest.main()
