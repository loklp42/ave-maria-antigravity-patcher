"""Extract release title and body for a git tag from CHANGELOG.md.

Used both by `.github/workflows/release.yml` on tag pushes and locally to keep
GitHub Releases uniformly named and documented without duplicating releases.
"""

import argparse
import os
import re
import sys
from typing import Optional, Tuple

HEADER_RE = re.compile(
    r"^##\s+(?P<tag>v[^\s]+)(?:\s+\((?P<date>[^)]+)\))?\s+[—-]\s+(?P<rest>.+?)\s*$"
)


def parse_changelog_entry(changelog_text: str, tag: str) -> Optional[Tuple[str, str]]:
    """Returns `(release_title, release_body)` for `tag` or None if not found.

    Keeps the GitHub Release title short (`vX.Y.Z (AG A.B.x)`) so it fits on a
    single line in GitHub's "On this page" sidebar, and moves the descriptive
    headline into the release body.
    """
    lines = changelog_text.splitlines()
    start_idx = None
    short_title = None
    headline = None
    for idx, line in enumerate(lines):
        m = HEADER_RE.match(line.strip())
        if m and m.group("tag") == tag:
            rest = m.group("rest").strip()
            if "·" in rest:
                title_part, compat_part = [p.strip() for p in rest.split("·", 1)]
                ag_short = re.sub(r"^Antigravity\s+", "AG ", compat_part)
                short_title = f"{tag} ({ag_short})"
                headline = title_part
            else:
                short_title = tag
                headline = rest
            start_idx = idx + 1
            break

    if start_idx is None or short_title is None:
        return None

    body_lines = []
    for line in lines[start_idx:]:
        if line.startswith("## "):
            break
        body_lines.append(line)

    # Trim leading/trailing blank lines and separator `---`
    while body_lines and (not body_lines[0].strip() or body_lines[0].strip() == "---"):
        body_lines.pop(0)
    while body_lines and (not body_lines[-1].strip() or body_lines[-1].strip() == "---"):
        body_lines.pop()

    body = "\n".join(body_lines)
    if headline:
        body = f"### {headline}\n\n{body}" if body else f"### {headline}"

    return short_title, body + "\n"


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Prepare GitHub Release title & notes from CHANGELOG.md")
    parser.add_argument("--tag", required=True, help="Git tag name, e.g. v2.38.0")
    parser.add_argument("--changelog", default="CHANGELOG.md", help="Path to CHANGELOG.md")
    parser.add_argument("--out-body", required=True, help="Where to write extracted markdown body")
    parser.add_argument("--out-title", default="", help="Optional path to write release title in UTF-8")
    parser.add_argument("--github-output", default="", help="Optional GITHUB_OUTPUT file path")
    args = parser.parse_args(argv)

    text = ""
    if os.path.isfile(args.changelog):
        with open(args.changelog, "r", encoding="utf-8") as f:
            text = f.read()

    parsed = parse_changelog_entry(text, args.tag)
    if parsed:
        title, body = parsed
    else:
        title = f"Ave Maria Antigravity Patcher {args.tag}"
        body = f"Релиз {args.tag}.\n"

    out_dir = os.path.dirname(os.path.abspath(args.out_body))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    with open(args.out_body, "w", encoding="utf-8") as f:
        f.write(body)

    if args.out_title:
        title_dir = os.path.dirname(os.path.abspath(args.out_title))
        if title_dir:
            os.makedirs(title_dir, exist_ok=True)
        with open(args.out_title, "w", encoding="utf-8") as f:
            f.write(title)

    if args.github_output:
        with open(args.github_output, "a", encoding="utf-8") as f:
            f.write(f"release_title={title}\n")

    print(title)
    return 0


if __name__ == "__main__":
    sys.exit(main())
