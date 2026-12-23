#!/usr/bin/env python3
"""Verify pinned pstack source files, local references and skill entry points."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parent.parent
LINK = re.compile(r"\[[^\]]*\]\(([^)]+)\)")
SOURCE_MANIFEST = "docs/third-party/pstack-claude/upstream-manifest.json"
SOURCE_DIGEST = "71a943ad4fabecff17c6765f79b81363f7b33769790aa3ea473c3a68f5d2767a"
EXECUTABLES = {
    ".agents/skills/poteto-mode/scripts/watch-pr/ship-pr",
    ".agents/skills/poteto-mode/scripts/watch-pr/watch-pr",
    ".agents/skills/poteto-mode/scripts/worktree-audit.mjs",
    ".agents/skills/reflect/scripts/find-transcript.mjs",
    ".agents/skills/setup-pstack/scripts/check-sheet.sh",
    ".agents/skills/show-me-your-work/scripts/log.sh",
    ".agents/skills/statechart/scripts/statechart",
    ".agents/skills/statechart/scripts/test/java.ts",
}
ADAPTERS = {
    ".agents/skills/poteto-mode/references/runtime.md",
    ".agents/skills/tdd/agents/openai.yaml",
    ".agents/skills/tdd/references/legacy-dev-base.md",
    ".agents/skills/tdd/references/legacy-minori-v2.md",
}
RUNTIME_DIRS = {"node_modules", "__pycache__", ".venv"}
RUNTIME_LINKS = {
    "../../../../AGENTS.md",
    "../../github-workflow/SKILL.md",
    "../../verify/SKILL.md",
    "../../../../docs/workflows.md#長い作業の再開",
}
HEADING = re.compile(r"^#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$", re.M)
FENCE = re.compile(r"^(`{3,}|~{3,})[^\n]*\n.*?(?:^\1[ \t]*$|\Z)", re.M | re.S)
COMMENT = re.compile(r"<!--.*?(?:-->|\Z)", re.S)


def contained_file(path, root):
    return not path.is_symlink() and path.is_file() and root in path.resolve().parents


def heading_anchor(text):
    return re.sub(r"[^\w\- ]", "", text.strip().lower()).replace(" ", "-")


def heading_anchors(document):
    text = COMMENT.sub("", FENCE.sub("", document.read_text()))
    return {heading_anchor(match[1]) for match in HEADING.finditer(text)}


def required_adapter_links(document, targets, root):
    """Check routing structure, not the semantic correctness of instructions."""
    if not contained_file(document, root):
        return [f"missing or unsafe adapter: {document.relative_to(root)}"]
    actual = {match[1] for match in LINK.finditer(document.read_text())}
    actual_paths = {link.split("#", 1)[0] for link in actual}
    problems = []
    for target in sorted(targets):
        path, _, fragment = target.partition("#")
        linked = target in actual if fragment else path in actual_paths
        source = document.relative_to(root)
        if not linked:
            problems.append(f"missing adapter link: {source} -> {target}")
        elif not fragment:
            continue
        elif not contained_file(document.parent / path, root):
            problems.append(f"missing or unsafe adapter target: {source} -> {target}")
        elif fragment not in heading_anchors(document.parent / path):
            problems.append(f"missing adapter heading: {source} -> {target}")
    return problems


def check(root, trusted_digest=SOURCE_DIGEST):
    root = Path(root).resolve()
    manifest_path = root / "docs/pstack-manifest.json"
    if manifest_path.is_symlink() or root not in manifest_path.resolve().parents:
        return ["unsafe manifest"]
    manifest = json.loads(manifest_path.read_text())
    problems = []
    paths = set()
    for relative in (".agents", ".agents/skills", ".claude", ".claude/skills"):
        directory = root / relative
        if directory.is_symlink() or (directory.exists() and not directory.is_dir()):
            problems.append(f"unsafe directory: {relative}")
    if problems:
        return problems
    source_path = root / SOURCE_MANIFEST
    if source_path.is_symlink() or root not in source_path.resolve().parents:
        return ["unsafe source manifest"]
    source_bytes = source_path.read_bytes()
    if hashlib.sha256(source_bytes).hexdigest() != trusted_digest:
        return ["source manifest anchor drift"]
    source = json.loads(source_bytes)
    for key in ("repository", "commit", "version", "skills"):
        if manifest.get(key) != source.get(key):
            problems.append(f"source manifest mismatch: {key}")
    for key in ("files", "licenseFiles"):
        expected = []
        for record in source.get(key, []):
            projected_record = dict(record)
            if not record["path"].startswith("docs/"):
                projected_record["path"] = ".agents/skills/" + record["path"]
            expected.append(projected_record)
        if manifest.get(key, []) != expected:
            problems.append(f"source manifest mismatch: {key}")
    if not re.fullmatch(r"[a-f0-9]{40}", manifest.get("commit", "")):
        problems.append("manifest: 固定commitが不正")
    for record in [*manifest["files"], *manifest.get("licenseFiles", [])]:
        relative = Path(record["path"])
        path = root / relative
        if relative.is_absolute() or ".." in relative.parts or root not in path.resolve().parents:
            problems.append(f"manifest: 範囲外のpath {relative}")
            continue
        if relative.as_posix() in paths:
            problems.append(f"manifest: pathが重複 {relative}")
        paths.add(relative.as_posix())
        if not path.is_file() or path.is_symlink():
            problems.append(f"missing: {relative}")
            continue
        if hashlib.sha256(path.read_bytes()).hexdigest() != record["sha256"]:
            problems.append(f"source drift: {relative}")
        if bool(path.stat().st_mode & 0o111) != (relative.as_posix() in EXECUTABLES):
            problems.append(f"executable mode drift: {relative}")
        if relative.parts[:2] == (".agents", "skills"):
            package_path = Path(*relative.parts[2:])
            projected = root / ".claude/skills" / package_path
            if root not in projected.resolve().parents or not projected.is_file():
                problems.append(f"projection missing or unsafe: {package_path}")
            elif hashlib.sha256(projected.read_bytes()).hexdigest() != record["sha256"]:
                problems.append(f"projection drift: {package_path}")
        elif relative.parts[:3] != ("docs", "third-party", "pstack-claude"):
            problems.append(f"unexpected manifest path: {relative}")
    for name in manifest["skills"]:
        if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", name):
            problems.append(f"manifest: スキル名が不正 {name}")
            continue
        package = root / ".agents/skills" / name
        if package.is_symlink() or not package.is_dir():
            problems.append(f"unsafe or missing package: {name}")
            continue
        allowed = paths | ADAPTERS | {
            f".agents/skills/{name}/{filename}"
            for filename in ("SKILL.md", "UPSTREAM.md", "LICENSE-pstack", "LICENSE-cursor-team-kit", "LICENSE-thermos")
        }
        for item in package.rglob("*"):
            if any(part in RUNTIME_DIRS for part in item.relative_to(package).parts):
                continue
            relative_item = item.relative_to(root).as_posix()
            if item.is_symlink():
                problems.append(f"unexpected source symlink: {relative_item}")
            elif item.is_file() and relative_item not in allowed:
                problems.append(f"unmanifested file: {relative_item}")
        projected = root / ".claude/skills" / name
        expected_link = f"../../.agents/skills/{name}"
        if not projected.is_symlink() or projected.readlink().as_posix() != expected_link:
            problems.append(f"invalid projection link: {name}")
        entry = package / "SKILL.md"
        if not entry.is_file() or entry.is_symlink():
            problems.append(f"missing entry: {name}")
            continue
        text = entry.read_text()
        runtime_link = ("references/runtime.md" if name == "poteto-mode"
                        else "../poteto-mode/references/runtime.md")
        problems.extend(required_adapter_links(entry, {"UPSTREAM-SKILL.md", runtime_link}, root))
        front = re.match(r"---\n(.*?)\n---\n", text, re.S)
        if not front or not re.search(r"^name: " + re.escape(name) + r"$", front[1], re.M):
            problems.append(f"frontmatter: {name}")
        if not front or not re.search(r"^description: \S.+$", front[1], re.M):
            problems.append(f"description: {name}")
        upstream = package / "UPSTREAM-SKILL.md"
        if upstream.is_file() and not upstream.is_symlink():
            source_front = re.match(r"---\n(.*?)\n---\n", upstream.read_text(), re.S)
            if source_front and front:
                for field in ("user-invocable", "paths"):
                    original = re.search(r"^" + field + r": (.+)$", source_front[1], re.M)
                    adapted = re.search(r"^" + field + r": (.+)$", front[1], re.M)
                    if (original.group(1) if original else None) != (adapted.group(1) if adapted else None):
                        problems.append(f"metadata drift: {name}/{field}")
        for required in ("UPSTREAM-SKILL.md", "UPSTREAM.md", "LICENSE-pstack", "LICENSE-cursor-team-kit"):
            if not (package / required).is_file():
                problems.append(f"missing: {name}/{required}")
        for document in package.rglob("*.md"):
            if document.is_symlink() or any(part in RUNTIME_DIRS for part in document.relative_to(package).parts):
                continue
            for match in LINK.finditer(document.read_text()):
                target = match[1].split("#", 1)[0]
                if not target or "://" in target or target.startswith(("mailto:", "<")):
                    continue
                destination = (document.parent / target).resolve()
                if root not in destination.parents:
                    problems.append(f"unsafe link: {document.relative_to(root)} -> {target}")
                elif not destination.exists():
                    problems.append(f"broken link: {document.relative_to(root)} -> {target}")
    if "poteto-mode" in manifest["skills"]:
        runtime = root / ".agents/skills/poteto-mode/references/runtime.md"
        problems.extend(required_adapter_links(runtime, RUNTIME_LINKS, root))
    return problems


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args()
    try:
        problems = check(args.root)
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 1
    if problems:
        print("\n".join(problems), file=sys.stderr)
        return 1
    manifest = json.loads((args.root / "docs/pstack-manifest.json").read_text())
    print(f"OK: pstack {manifest['version']}, {len(manifest['skills'])} skills, {len(manifest['files'])} pinned files")
    return 0


if __name__ == "__main__":
    sys.exit(main())
