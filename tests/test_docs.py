"""Check local Markdown links and heading anchors without network or dependencies."""

import re
import unittest
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
LINK = re.compile(r"\]\(([^)\s]+)\)")


def anchors(doc: Path) -> set[str]:
    """Return the heading anchors GitHub generates, numbering repeated headings."""
    found: set[str] = set()
    seen: dict[str, int] = {}
    fenced = False
    for line in doc.read_text(encoding="utf-8").splitlines():
        if line.startswith("```"):
            fenced = not fenced
        heading = re.match(r"#{1,6} (.+)", line)
        if fenced or not heading:
            continue
        text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", heading[1]).strip().lower()
        slug = re.sub(r"[^\w\- ]", "", text).replace(" ", "-")
        count = seen.get(slug, 0)
        seen[slug] = count + 1
        found.add(f"{slug}-{count}" if count else slug)
    return found


class DocumentationTests(unittest.TestCase):
    def test_local_links(self) -> None:
        for pattern in (
            "*.md",
            "docs/**/*.md",
            "apps/*/README.md",
            "services/*/README.md",
            "apps/*/resources/README.md",
            "packages/contracts/*/README.md",
            "packages/storage/README.md",
        ):
            for doc in ROOT.glob(pattern):
                for href in LINK.findall(doc.read_text(encoding="utf-8")):
                    url = urlsplit(href)
                    if url.scheme or url.netloc:
                        continue
                    with self.subTest(doc=doc.relative_to(ROOT), link=href):
                        target = (doc.parent / unquote(url.path)).resolve() if url.path else doc
                        self.assertTrue(target.is_relative_to(ROOT), "Link leaves repository")
                        self.assertTrue(target.exists(), "Missing file or directory")
                        if url.fragment and target.suffix == ".md":
                            self.assertIn(unquote(url.fragment), anchors(target), "Missing heading")
