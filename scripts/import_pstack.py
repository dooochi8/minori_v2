#!/usr/bin/env python3
"""Import a pinned pstack-claude commit into the .agents/skills packages."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parent.parent
REPOSITORY = "https://github.com/michael-denyer/pstack-claude"
SKILLS_PREFIX = "plugins/pstack/skills/"
AGENTS_PREFIX = "plugins/pstack/agents/"
PLUGIN_AGENTS_DIR = "poteto-mode/references/plugin-agents/"
THERMOS_SKILLS = {"thermos", "thermo-nuclear-review", "thermo-nuclear-code-quality-review"}
DOC_LICENSES = ("LICENSE", "LICENSE-cursor-team-kit", "LICENSE-thermos", "NOTICE.md", "NOTICE-skills.md")
UPSTREAM_MANIFEST = "docs/third-party/pstack-claude/upstream-manifest.json"
PROJECT_MANIFEST = "docs/pstack-manifest.json"
DESCRIPTION = re.compile(r"^description: (\S.+)$", re.M)


def git(source, *args):
    return subprocess.run(["git", "-C", str(source), *args], check=True, capture_output=True).stdout


def tree(source, commit):
    entries = {}
    for line in git(source, "ls-tree", "-r", "-z", commit, "plugins/pstack").split(b"\0"):
        if not line:
            continue
        meta, path = line.decode().split("\t", 1)
        mode, kind, _ = meta.split(" ")
        if kind == "blob":
            entries[path] = mode
    return entries


def destination(source_path):
    if source_path.startswith(AGENTS_PREFIX):
        return PLUGIN_AGENTS_DIR + source_path.removeprefix(AGENTS_PREFIX)
    skill, relative = source_path.removeprefix(SKILLS_PREFIX).split("/", 1)
    if relative == "SKILL.md":
        relative = "UPSTREAM-SKILL.md"
    return f"{skill}/{relative}"


def upstream_note(skill, commit, version, has_attachments):
    license_line = "- License: [MIT](LICENSE-pstack)。cursor-team-kit由来部分は[同梱ライセンス](LICENSE-cursor-team-kit)。"
    if skill in THERMOS_SKILLS:
        license_line += "thermos由来部分は[同梱ライセンス](LICENSE-thermos)。"
    return "\n".join([
        "# pstack-claudeの出典",
        "",
        f"- Repository: {REPOSITORY}",
        f"- Commit: `{commit}`",
        f"- Version: `{version}`",
        f"- Source: `{SKILLS_PREFIX}{skill}/`",
        license_line,
        "",
        "元の入口は [UPSTREAM-SKILL.md](UPSTREAM-SKILL.md) に無改変で保持。"
        + ("付属資料・スクリプトも保持し、" if has_attachments else "")
        + "日本語の入口と [実行対応](../poteto-mode/references/runtime.md) を追加した。"
        "全採用ファイルのハッシュと範囲は リポジトリルートの `docs/pstack-adoption.md` と `docs/pstack-manifest.json`で検査する。",
        "",
    ])


def write_blob(source, commit, source_path, target, executable):
    target.parent.mkdir(parents=True, exist_ok=True)
    data = git(source, "show", f"{commit}:{source_path}")
    target.write_bytes(data)
    target.chmod(0o755 if executable else 0o644)
    return hashlib.sha256(data).hexdigest()


def run(source, commit, root):
    commit = git(source, "rev-parse", f"{commit}^{{commit}}").decode().strip()
    version = git(source, "show", f"{commit}:VERSION").decode().strip()
    entries = tree(source, commit)
    skills_root = root / ".agents/skills"
    skills = sorted({p.removeprefix(SKILLS_PREFIX).split("/", 1)[0]
                     for p in entries if p.startswith(SKILLS_PREFIX)})

    descriptions = {}
    for skill in skills:
        entry = skills_root / skill / "SKILL.md"
        found = DESCRIPTION.search(entry.read_text()) if entry.is_file() else None
        if not found:
            raise SystemExit(f"日本語の入口がない: .agents/skills/{skill}/SKILL.md")
        descriptions[skill] = found[1]

    previous = json.loads((root / PROJECT_MANIFEST).read_text())
    for record in previous["files"]:
        stale = root / record["path"]
        if stale.is_file():
            stale.unlink()
    dropped = sorted(set(previous["skills"]) - set(skills))
    for skill in dropped:
        shutil.rmtree(skills_root / skill, ignore_errors=True)
        projection = root / ".claude/skills" / skill
        if projection.is_symlink():
            projection.unlink()

    selected = sorted(p for p in entries
                      if (p.startswith(SKILLS_PREFIX)
                          and p.removeprefix(SKILLS_PREFIX).split("/", 1)[0] in skills)
                      or (p.startswith(AGENTS_PREFIX) and p.endswith(".md")))
    files = []
    executables = []
    for source_path in selected:
        relative = destination(source_path)
        executable = entries[source_path] == "100755"
        digest = write_blob(source, commit, source_path, skills_root / relative, executable)
        files.append({"source": source_path, "path": relative, "sha256": digest})
        if executable:
            executables.append(".agents/skills/" + relative)

    license_files = []
    for name in DOC_LICENSES:
        digest = write_blob(source, commit, name, root / "docs/third-party/pstack-claude" / name, False)
        license_files.append({"path": f"docs/third-party/pstack-claude/{name}", "sha256": digest})
    for skill in skills:
        copies = [("LICENSE", "LICENSE-pstack"), ("LICENSE-cursor-team-kit", "LICENSE-cursor-team-kit")]
        if skill in THERMOS_SKILLS:
            copies.append(("LICENSE-thermos", "LICENSE-thermos"))
        for name, target in copies:
            digest = write_blob(source, commit, name, skills_root / skill / target, False)
            license_files.append({"path": f"{skill}/{target}", "sha256": digest})
        has_attachments = any(p.startswith(f"{SKILLS_PREFIX}{skill}/") and p != f"{SKILLS_PREFIX}{skill}/SKILL.md"
                              for p in selected)
        (skills_root / skill / "UPSTREAM.md").write_text(upstream_note(skill, commit, version, has_attachments))

    for directory in sorted(skills_root.rglob("*"), reverse=True):
        if directory.is_dir() and not directory.is_symlink() and not any(directory.iterdir()):
            directory.rmdir()

    upstream = {
        "schemaVersion": 1,
        "repository": REPOSITORY,
        "commit": commit,
        "version": version,
        "skills": descriptions,
        "files": files,
        "licenseFiles": license_files,
    }
    anchor = root / UPSTREAM_MANIFEST
    anchor.write_text(json.dumps(upstream, ensure_ascii=False, indent=2) + "\n")
    project = dict(upstream)
    project["files"] = [{**r, "path": ".agents/skills/" + r["path"]} for r in files]
    project["licenseFiles"] = [r if r["path"].startswith("docs/") else {**r, "path": ".agents/skills/" + r["path"]}
                               for r in license_files]
    project["importedFrom"] = {"repository": REPOSITORY, "commit": commit}
    (root / PROJECT_MANIFEST).write_text(json.dumps(project, ensure_ascii=False, indent=2) + "\n")

    print(f"pstack {version} ({commit}): {len(skills)} skills, {len(files)} files, {len(license_files)} license files")
    if dropped:
        print("上流で消えたスキルを削除: " + ", ".join(dropped))
    print(f"SOURCE_DIGEST = {hashlib.sha256(anchor.read_bytes()).hexdigest()}")
    print("EXECUTABLES:")
    print("\n".join(sorted(executables)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="pstack-claudeのローカルclone")
    parser.add_argument("commit", help="固定するcommit")
    parser.add_argument("--root", type=Path, default=ROOT)
    args = parser.parse_args()
    if shutil.which("git") is None:
        print("git is required", file=sys.stderr)
        return 1
    run(args.source.resolve(), args.commit, args.root.resolve())
    return 0


if __name__ == "__main__":
    sys.exit(main())
