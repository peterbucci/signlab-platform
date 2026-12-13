"""Offline tests. Never use GitHub or real credentials."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import publish as p


def plan():
    epic = dict(id="E1", kind="Epic", title="Build", parent=None, depends_on=[],
                priority="P1", status="Backlog", phase="M0", effort="M", body="Example")
    story = dict(epic, id="S01", parent="E1", title="Prototype", kind="Story", status="Ready")
    return [epic, story, dict(story, id="S02", title="Test", depends_on=["S01"])]


class FakeGitHub(p.GitHub):
    def __init__(self):
        super().__init__(apply=True)
        self.entities = {p.API + "/labels": [], p.API + "/issues": []}
        self.fields = {"Status": [{"name": "Todo", "id": "0", "color": "GRAY", "description": ""}]}
        self.values = {}
        self.operations = []

    def pages(self, path, optional=False):
        return list(self.entities.setdefault(path.split("?")[0], []))

    def api(self, path, body=None, **kwargs):
        self.operations.append(path)
        records = self.entities.setdefault(path, [])
        if path.endswith("/issues"):
            n = len(records) + 10
            body = dict(body, user={"login": p.OWNER}, labels=[dict(name=s) for s in body["labels"]],
                        id=n + 100, number=n, node_id=f"I{n}")
        if path.endswith("/sub_issues"):
            body = {"id": body["sub_issue_id"]}
        records.append(body)
        return body

    def gql(self, query, **kwargs):
        assert query.count("{") == query.count("}")
        page = {"pageInfo": {"hasNextPage": False}}
        if "fields(first:" in query:
            fields = [dict(id=k, name=k, options=opts) for k, opts in self.fields.items()]
            return {"node": {"fields": {"nodes": fields}}}
        if "items(first:" in query:
            nodes = []
            for key, pairs in self.values.items():
                values = [dict(field={"name": k}, name=v) for k, v in pairs.items()]
                nodes.append(dict(id=key, content={"id": key}, fieldValues={"nodes": values}))
            return {"node": {"items": dict(page, nodes=nodes)}}
        self.operations.append(query)
        if "updateProjectV2ItemFieldValue" in query:
            for k, v in kwargs.items():
                self.values[v["itemId"]][k] = v["value"]["singleSelectOptionId"]
            return {}
        if "addProjectV2ItemById" in query:
            node = kwargs["i"]["contentId"]
            self.values[node] = {}
            return {"addProjectV2ItemById": {"item": {"id": node}}}
        for method in ["createProjectV2Field", "updateProjectV2Field"]:
            if method in query:
                args = kwargs["i"]
                name = args.get("fieldId") or args["name"]
                self.fields[name] = [dict(o, id=o.get("id", o["name"])) for o in args["singleSelectOptions"]]
                return {method: {}}
        raise AssertionError("Unexpected API call")


class PublishTests(unittest.TestCase):
    def setUp(self):
        quiet = patch("builtins.print")
        quiet.start()
        self.addCleanup(quiet.stop)

    def test_backlog_validation(self):
        self.assertEqual(p.validate(plan()), plan())
        for invalid in (dict(id="S01"), dict(parent="S01"), dict(priority="P8"),
                        dict(depends_on=["S02"]), dict(title="")):
            rows = plan()
            rows[2].update(invalid)
            with self.assertRaises(ValueError):
                p.validate(rows)

    def test_allowlist(self):
        for path in [".env", "data/clip.mp4", "tools/credentials.py", "legacy/raw.js",
                     ".github/workflows/go.yml", "tokens.json", "model.keras", "README/md"]:
            self.assertIsNone(p.FILES.fullmatch(path))
        self.assertTrue(p.SECRET.search("ghp_" + "a" * 35))
        self.assertFalse(p.SECRET.search(Path(p.__file__).read_text(encoding="utf-8")))

    @patch.object(p, "run")
    def test_preflight(self, run):
        for login, scope in [("other", "repo, project"), (p.OWNER, "public_repo, read:project")]:
            run.return_value = f'HTTP/2 200 OK\nX-OAuth-Scopes: {scope}\n\n{{"login":"{login}"}}'
            with self.assertRaises(ValueError):
                p.GitHub().auth()
        run.return_value = ('HTTP/2 200 OK\r\nX-OAuth-Scopes: project, public_repo\r\n\r\n'
                            '{"login":"peterbucci","node_id":"viewer"}')
        self.assertEqual(p.GitHub().auth(), "viewer")

    @patch.object(p, "run")
    def test_dry_run_blocks_writes(self, run):
        gh = p.GitHub()
        with self.assertRaises(ValueError):
            gh.api("user/repos", {"name": "x"})
        with self.assertRaises(ValueError):
            gh.mutate("createProjectV2", {})
        run.assert_not_called()

    @patch.object(p, "git")
    def test_never_push_to_divergent_repo(self, git):
        gh = FakeGitHub()
        gh.auth = lambda: "viewer"
        gh.repository = lambda: ("repo", "different")
        with self.assertRaises(ValueError):
            gh.publish("reviewed", plan())
        git.assert_not_called()
        self.assertEqual([], gh.operations)

    def test_native_links_fields_resume_and_verify(self):
        gh = FakeGitHub()
        rows = plan()
        first = gh.issues(rows[:2], True)
        gh.sync_cards("P", rows[:2], first, True)
        issues = gh.issues(rows, True)
        gh.sync_cards("P", rows, issues, True)
        self.assertEqual(len(issues), 3)
        self.assertEqual(len(gh.entities[p.API + "/issues/10/sub_issues"]), 2)
        self.assertIn("Depends on #11", issues["S02"]["body"])
        self.assertEqual(gh.values["I11"]["Status"], "Ready")
        self.assertEqual(gh.fields["Status"][0]["id"], "0")
        gh.operations.clear()
        for configure in (False, True):
            gh.sync_cards("P", rows, gh.issues(rows, configure), configure)
        self.assertEqual(gh.operations, [])
        issues["S02"]["title"] = "Renamed"
        with self.assertRaises(ValueError):
            gh.issues(rows, True)

    def test_project_must_be_private_linked_and_unique(self):
        project = dict(title=p.TITLE, public=False, closed=False, owner={"login": p.OWNER},
                       repositories={"nodes": [{"id": "R"}]})
        gh = p.GitHub()
        for nodes in [[dict(project, public=True)], [project, project], [dict(project, closed=True)],
                      [dict(project, owner={"login": "other"})], [dict(project, repositories={"nodes": []})]]:
            with patch.object(gh, "gql", return_value={"viewer": {"projectsV2": {
                    "nodes": nodes, "pageInfo": {"hasNextPage": False}}}}):
                with self.assertRaises(ValueError):
                    gh.project("R")

    @patch.object(p, "git")
    def test_first_publish_and_repeat(self, git):
        gh = FakeGitHub()
        gh.auth = lambda: "viewer"
        gh.project = lambda repo: {"id": "P", "url": "project"}
        remote = p.URL + ".git"
        state = {"head": None}
        gh.repository = lambda: ("repo", state["head"])

        def emulate_git(*args):
            if args[0] == "ls-remote":
                return remote
            if args[0] == "config":
                return ""
            self.assertIn("push", args)
            self.assertNotIn("--force", args)
            self.assertEqual(args[-2:], (remote, "reviewed:refs/heads/main"))
            state["head"] = "reviewed"

        git.side_effect = emulate_git
        gh.publish("reviewed", plan())
        gh.operations.clear()
        git.reset_mock()
        gh.publish("reviewed", plan())
        git.assert_not_called()
        self.assertEqual(gh.operations, [])


if __name__ == "__main__":
    unittest.main()
