"""Verify the published plan, dependencies, project fields and cross-links offline."""
import json
from pathlib import Path
import re
import unittest
from unittest.mock import patch

from test_publish import FakeGitHub, p

ROOT = Path(__file__).resolve().parents[1]
ITEMS = json.loads((ROOT / "planning/backlog.json").read_text(encoding="utf-8"))["items"]
BY_ID = {item["id"]: item for item in ITEMS}


class RoadmapTests(unittest.TestCase):
    def test_dependencies_and_coverage(self):
        p.validate(ITEMS)
        roadmap = (ROOT / "docs/ROADMAP.md").read_text(encoding="utf-8")
        expected = {f"S{i:02d}" for i in range(1, 30)} | {f"E{i}" for i in range(1, 8)}
        self.assertEqual(set(BY_ID), expected)
        ready = {r["id"] for r in ITEMS if r["status"] == "Ready"}
        self.assertEqual(ready, {"S01", "S02", "S05"})
        for key, row in BY_ID.items():
            self.assertIn(row["title"], roadmap)
            self.assertFalse(p.SECRET.search(row["body"]))
            if row["kind"] == "Epic":
                self.assertIn("## Exit criteria", row["body"])
                continue
            parent = BY_ID[row["parent"]]
            self.assertEqual(row["phase"], parent["phase"])
            self.assertIn(f'**{key}** {row["title"]}', parent["body"])
            self.assertEqual(row["body"].count("- [ ] "), 3)
            self.assertEqual(key in ready, not row["depends_on"])
            for dep in row["depends_on"]:
                self.assertEqual(BY_ID[dep]["kind"], "Story")
                self.assertLessEqual(BY_ID[dep]["phase"], row["phase"])

    def test_demo_gates_before_release(self):
        for row in ITEMS:
            if row["parent"] == "E2" or row["id"] in {"S18", "S26", "S27"}:
                self.assertEqual(row["priority"], "P0")
        ancestors = set()
        pending = ["S29"]
        while pending:
            key = pending.pop()
            if key not in ancestors:
                pending.extend(BY_ID[key]["depends_on"])
                ancestors.add(key)
        self.assertEqual(ancestors, {k for k in BY_ID if k.startswith("S")})
        self.assertIn("64 × 126", BY_ID["S17"]["body"])

    def test_repository_links(self):
        for doc in [*ROOT.glob("*.md"), *(ROOT / "docs").glob("*.md")]:
            for path in re.findall(r"\]\(([^)]+)\)", doc.read_text(encoding="utf-8")):
                if not path.startswith("https://"):
                    self.assertTrue((doc.parent / path).is_file(), path)
        for row in ITEMS:
            link = re.search(re.escape(p.URL) + r"/blob/main/([^)]+)", row["body"])
            self.assertIsNotNone(link, row["id"])
            self.assertTrue((ROOT / link[1]).is_file(), link[1])

    @patch("builtins.print")
    def test_mocked_full_project_and_resume(self, _):
        gh = FakeGitHub()
        issues = gh.issues(ITEMS, True)
        gh.sync_cards("P", ITEMS, issues, True)
        links = sum(len(v) for k, v in gh.entities.items() if k.endswith("/sub_issues"))
        self.assertEqual(links, 29)
        self.assertEqual(len(gh.values), len(ITEMS))
        for item in ITEMS:
            fields = gh.values[issues[item["id"]]["node_id"]]
            self.assertEqual(fields, {k: item[k.lower()] for k in p.FIELDS})
        gh.operations.clear()
        gh.sync_cards("P", ITEMS, gh.issues(ITEMS, True), True)
        self.assertEqual(gh.operations, [])


if __name__ == "__main__":
    unittest.main()
