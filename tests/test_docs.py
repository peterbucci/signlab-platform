"""Check local Markdown links without contacting GitHub or installing dependencies."""

import re
import unittest
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
LINK = re.compile(r"\]\(([^)\s]+)\)")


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
                    if url.scheme or url.netloc or not url.path:
                        continue
                    with self.subTest(doc=doc.relative_to(ROOT), link=href):
                        target = (doc.parent / unquote(url.path)).resolve()
                        self.assertTrue(target.is_relative_to(ROOT), "Link leaves repository")
                        self.assertTrue(target.exists(), "Missing file or directory")
