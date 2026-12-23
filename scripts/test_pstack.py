"""Exercise minori's pinned-source and relative-projection checks in isolation."""
import hashlib
import copy
import json
from pathlib import Path
import subprocess
import tempfile
import unittest

from check_pstack import check, required_adapter_links, RUNTIME_LINKS

ROOT = Path(__file__).resolve().parent.parent


class PstackIntegrityTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="minori pstack ")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        (self.root / "docs").mkdir()
        self.package = self.root / ".agents/skills/example"
        self.package.mkdir(parents=True)
        for name in ("UPSTREAM.md", "LICENSE-pstack", "LICENSE-cursor-team-kit"):
            (self.package / name).write_text("fixture\n")
        source = self.package / "UPSTREAM-SKILL.md"
        source.write_text("original\n")
        runtime = self.root / ".agents/skills/poteto-mode/references/runtime.md"
        runtime.parent.mkdir(parents=True)
        runtime.write_text("fixture runtime\n")
        (self.package / "SKILL.md").write_text(
            "---\nname: example\ndescription: テスト用の入口。\n---\n\n"
            "[手順](UPSTREAM-SKILL.md)\n[実行対応](../poteto-mode/references/runtime.md)\n")
        self.link = self.root / ".claude/skills/example"
        self.link.parent.mkdir(parents=True)
        self.link.symlink_to("../../.agents/skills/example")
        self.manifest = {
            "version": "fixture", "commit": "a" * 40, "skills": {"example": "テスト用"},
            "files": [{"path": ".agents/skills/example/UPSTREAM-SKILL.md",
                       "source": "skills/example/SKILL.md",
                       "sha256": hashlib.sha256(source.read_bytes()).hexdigest()}],
        }
        self.save_manifest()
        self.pin_fixture_manifest()

    def save_manifest(self):
        (self.root / "docs/pstack-manifest.json").write_text(json.dumps(self.manifest))

    def pin_fixture_manifest(self):
        source = copy.deepcopy(self.manifest)
        for record in [*source["files"], *source.get("licenseFiles", [])]:
            record["path"] = record["path"].removeprefix(".agents/skills/")
        anchor = self.root / "docs/third-party/pstack-claude/upstream-manifest.json"
        anchor.parent.mkdir(parents=True, exist_ok=True)
        anchor.write_text(json.dumps(source))
        self.trusted_digest = hashlib.sha256(anchor.read_bytes()).hexdigest()

    def check_fixture(self):
        return check(self.root, trusted_digest=self.trusted_digest)

    def test_original_drift_and_missing_reference_are_detected(self):
        self.assertEqual(self.check_fixture(), [])
        (self.package / "UPSTREAM-SKILL.md").write_text("changed\n")
        self.assertTrue(any("source drift" in p for p in self.check_fixture()))
        (self.package / "UPSTREAM-SKILL.md").unlink()
        problems = self.check_fixture()
        self.assertTrue(any("missing" in p for p in problems))
        self.assertTrue(any("broken link" in p for p in problems))

    def test_manifest_cannot_read_outside_checkout(self):
        for path in ("../../outside", "/outside"):
            with self.subTest(path=path):
                self.manifest["files"][0]["path"] = path
                self.save_manifest()
                self.assertTrue(any("範囲外" in p for p in self.check_fixture()))

    def test_duplicate_paths_and_invalid_commit_are_detected(self):
        self.manifest["commit"] = "unfixed"
        self.manifest["files"].append(dict(self.manifest["files"][0]))
        self.save_manifest()
        problems = self.check_fixture()
        self.assertTrue(any("固定commit" in p for p in problems))
        self.assertTrue(any("重複" in p for p in problems))

    def test_missing_wrong_and_real_directory_projections_are_rejected(self):
        self.link.unlink()
        self.assertTrue(any("projection" in p for p in self.check_fixture()))
        self.link.symlink_to("../../.agents/skills/missing")
        self.assertTrue(any("invalid projection" in p for p in self.check_fixture()))
        self.link.unlink()
        self.link.mkdir()
        self.assertTrue(any("invalid projection" in p for p in self.check_fixture()))

    def test_external_management_symlink_is_rejected_without_following_it(self):
        with tempfile.TemporaryDirectory() as outside:
            self.link.unlink()
            self.link.parent.rmdir()
            self.link.parent.symlink_to(outside, target_is_directory=True)
            self.assertEqual(self.check_fixture(), ["unsafe directory: .claude/skills"])
            self.assertEqual(list(Path(outside).iterdir()), [])

    def test_missing_license_and_broken_entry_link_are_detected(self):
        (self.package / "LICENSE-pstack").unlink()
        with (self.package / "SKILL.md").open("a") as entry:
            entry.write("[missing](references/missing.md)\n")
        problems = self.check_fixture()
        self.assertTrue(any("LICENSE-pstack" in p for p in problems))
        self.assertTrue(any("broken link" in p for p in problems))

    def test_pinned_license_hash_is_checked(self):
        license_path = self.root / "docs/third-party/pstack-claude/LICENSE"
        license_path.parent.mkdir(parents=True, exist_ok=True)
        license_path.write_text("license\n")
        self.manifest["licenseFiles"] = [{
            "path": "docs/third-party/pstack-claude/LICENSE",
            "sha256": hashlib.sha256(license_path.read_bytes()).hexdigest(),
        }]
        self.save_manifest()
        self.pin_fixture_manifest()
        self.assertEqual(self.check_fixture(), [])
        license_path.write_text("changed\n")
        self.assertTrue(any("source drift" in p for p in self.check_fixture()))

    def test_malformed_manifest_cli_fails_closed(self):
        (self.root / "docs/pstack-manifest.json").write_text("{")
        result = subprocess.run(
            ["python3", str(ROOT / "scripts/check_pstack.py"), "--root", str(self.root)],
            capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 1)
        self.assertIn("ERROR:", result.stderr)

    def test_repository_sources_and_entry_points_resolve(self):
        self.assertEqual(check(ROOT), [])

    def test_content_and_manifest_hash_cannot_be_changed_together(self):
        source = self.package / "UPSTREAM-SKILL.md"
        source.write_text("tampered\n")
        self.manifest["files"][0]["sha256"] = hashlib.sha256(source.read_bytes()).hexdigest()
        self.save_manifest()
        self.assertIn("source manifest mismatch: files", self.check_fixture())

    def test_changing_the_trusted_anchor_is_detected(self):
        anchor = self.root / "docs/third-party/pstack-claude/upstream-manifest.json"
        anchor.write_text("{}")
        self.assertEqual(self.check_fixture(), ["source manifest anchor drift"])

    def test_unregistered_files_and_executable_changes_are_detected(self):
        extra = self.package / "references/UNMANIFESTED.md"
        extra.parent.mkdir()
        extra.write_text("unexpected")
        self.assertTrue(any("unmanifested" in p for p in self.check_fixture()))
        source = self.package / "UPSTREAM-SKILL.md"
        source.chmod(0o755)
        self.assertTrue(any("executable mode drift" in p for p in self.check_fixture()))

    def test_invocation_and_path_metadata_are_preserved(self):
        source = self.package / "UPSTREAM-SKILL.md"
        source.write_text("---\nname: example\nuser-invocable: false\npaths: [\"**/*.ts\"]\n---\n")
        self.manifest["files"][0]["sha256"] = hashlib.sha256(source.read_bytes()).hexdigest()
        self.save_manifest()
        self.pin_fixture_manifest()
        problems = self.check_fixture()
        self.assertIn("metadata drift: example/user-invocable", problems)
        self.assertIn("metadata drift: example/paths", problems)

    def test_entry_body_and_runtime_routing_cannot_be_removed(self):
        entry = self.package / "SKILL.md"
        header = "---\nname: example\ndescription: テスト用の入口。\n---\n\n"
        for body in ("", "[手順](UPSTREAM-SKILL.md)\n"):
            with self.subTest(body=body):
                entry.write_text(header + body)
                self.assertTrue(any("missing adapter link" in p for p in self.check_fixture()))

    RESUME = "../../../../docs/workflows.md#長い作業の再開"
    SOURCE = ".agents/skills/poteto-mode/references/runtime.md"

    def runtime_fixture(self):
        runtime = self.root / self.SOURCE
        for target in RUNTIME_LINKS:
            path, _, fragment = target.partition("#")
            destination = (runtime.parent / path).resolve()
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_text(f"# 見出し\n\n## {fragment}\n" if fragment else "fixture\n")
        complete = "\n".join(f"[policy]({target})" for target in sorted(RUNTIME_LINKS))
        runtime.write_text(complete)
        return runtime, complete

    def runtime_problems(self, runtime):
        return required_adapter_links(runtime, RUNTIME_LINKS, self.root)

    def test_runtime_policy_links_are_required(self):
        runtime, complete = self.runtime_fixture()
        self.assertIn(self.RESUME, RUNTIME_LINKS)
        self.assertEqual(self.runtime_problems(runtime), [])
        for target in RUNTIME_LINKS:
            with self.subTest(target=target):
                runtime.write_text(complete.replace(f"[policy]({target})", ""))
                self.assertEqual(self.runtime_problems(runtime),
                                 [f"missing adapter link: {self.SOURCE} -> {target}"])
        runtime.write_text("本文のみ")
        self.assertEqual(len(self.runtime_problems(runtime)), 4)

    def test_runtime_resume_link_must_name_the_heading(self):
        runtime, complete = self.runtime_fixture()
        for wrong in ("../../../../docs/workflows.md", "../../../../docs/workflows.md#再開"):
            with self.subTest(link=wrong):
                runtime.write_text(complete.replace(f"({self.RESUME})", f"({wrong})"))
                self.assertEqual(self.runtime_problems(runtime),
                                 [f"missing adapter link: {self.SOURCE} -> {self.RESUME}"])

    def test_runtime_resume_heading_must_be_a_real_heading(self):
        runtime, _ = self.runtime_fixture()
        workflows = self.root / "docs/workflows.md"
        missing = [f"missing adapter heading: {self.SOURCE} -> {self.RESUME}"]
        cases = {
            "renamed": "# 見出し\n\n## 再開\n",
            "fenced": "```sh\n# 長い作業の再開\n```\n\n~~~\n## 長い作業の再開\n~~~\n",
            "unclosed fence": "# 見出し\n\n```\n## 長い作業の再開\n",
            "info is not a closing fence": "```\nx\n```py\n## 長い作業の再開\n",
            "comment": "<!--\n## 長い作業の再開\n-->\n",
            "unclosed comment": "<!--\n## 長い作業の再開\n",
        }
        for name, text in cases.items():
            with self.subTest(case=name):
                workflows.write_text(text)
                self.assertEqual(self.runtime_problems(runtime), missing)
        for text in ("## 長い作業の再開 ##\n", "```\nx\n```\n\n## 長い作業の再開\n"):
            with self.subTest(accepted=text):
                workflows.write_text(text)
                self.assertEqual(self.runtime_problems(runtime), [])

    def test_runtime_resume_target_must_be_a_contained_file(self):
        runtime, _ = self.runtime_fixture()
        docs = self.root / "docs"
        workflows = docs / "workflows.md"
        unsafe = [f"missing or unsafe adapter target: {self.SOURCE} -> {self.RESUME}"]
        (docs / "other.md").write_text("## 長い作業の再開\n")
        workflows.unlink()
        workflows.symlink_to("other.md")
        self.assertEqual(self.runtime_problems(runtime), unsafe)
        workflows.unlink()
        self.assertEqual(self.runtime_problems(runtime), unsafe)
        outside = tempfile.TemporaryDirectory(prefix="minori outside ")
        self.addCleanup(outside.cleanup)
        (Path(outside.name) / "workflows.md").write_text("## 長い作業の再開\n")
        moved = self.root / "docs-moved"
        docs.rename(moved)
        docs.symlink_to(outside.name)
        self.assertEqual(self.runtime_problems(runtime), unsafe)

if __name__ == "__main__":
    unittest.main()
