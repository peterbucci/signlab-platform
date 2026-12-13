"""One-time SignLab Platform bootstrap. Offline by default. See docs/PUBLISH.md."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
OWNER = "peterbucci"
REPO = OWNER + "/signlab-platform"
URL = "https://github.com/" + REPO
API = "repos/" + REPO
TITLE = "SignLab Platform"
FIELDS = {"Status": ["Backlog", "Ready", "In Progress", "Done"],
          "Priority": ["P0", "P1", "P2"], "Phase": [f"M{i}" for i in range(6)],
          "Effort": ["S", "M", "L"], "Kind": ["Epic", "Story"]}
FILES = re.compile(r"(?:README\.md|NOTICE\.md|\.gitignore|\.gitattributes|experiments\.html|"
                   r"planning/backlog\.json|legacy/runs\.js|"
                   r"docs/(?:PERFORMANCE|ARCHITECTURE|MIGRATION|ROADMAP|PUBLISH)\.md|"
                   r"tools/(?:experiments|publish|[a-z_]*(?:timing|performance)[a-z_]*)\.py|"
                   r"tests/test_(?:experiments|publish|plan|[a-z_]*(?:timing|performance)[a-z_]*)\.py)")
SECRET = re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:gh[pousr]_|github_pat_)[a-zA-Z0-9_]{25,}"
                    r"|AKIA[A-Z0-9]{16}|[A-Z]:[\\/]Users[\\/][^<>/\\ ]+[\\/]|/home/[\w.-]+/")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def validate(items):
    seen = {}
    for item in items:
        key = item["id"]
        epic = item["kind"] == "Epic"
        require(re.fullmatch(r"E[0-9]+" if epic else r"S[0-9]+", key)
                and key not in seen, f"Invalid or duplicate ID {key}")
        require(item["title"].strip() and item["body"].strip() and "\n" not in item["title"],
                f"Missing title/body or multiline title for {key}")
        for name, choices in FIELDS.items():
            require(item[name.lower()] in choices, f"Invalid {name} in {key}")
        parent = item["parent"]
        require(parent is None if epic else seen.get(parent) == "Epic", f"Invalid parent for {key}")
        require(all(dep in seen for dep in item["depends_on"]), f"Dependencies must precede {key}")
        seen[key] = item["kind"]
    require("Story" in seen.values(), "No stories in plan")
    return items


def run(*args, payload=None, optional=False):
    env = dict(os.environ, GH_HOST="github.com", GH_PROMPT_DISABLED="1",
               GIT_TERMINAL_PROMPT="0", GIT_NO_REPLACE_OBJECTS="1")
    proc = subprocess.run(args, cwd=ROOT, env=env, capture_output=True, timeout=150,
                          input=None if payload is None else json.dumps(payload).encode())
    if proc.returncode:
        error = proc.stderr.decode(errors="replace").strip()
        if optional and "HTTP 404" in error:
            return None
        raise RuntimeError(f"{args[0]} request failed. {error[:400]}")
    return proc.stdout.decode("utf-8")


def git(*args):
    return run("git", *args).strip()


def snapshot(pin=None):
    require((ROOT / ".git").is_dir(), "Initialize the extracted directory first. See docs/PUBLISH.md")
    require(git("branch", "--show-current") == "main", "Expected main")
    sha = git("rev-parse", "HEAD")
    require(not pin or pin == sha, "Expected full reviewed HEAD SHA")
    require(not git("status", "--porcelain", "--untracked-files=no"), "Tracked edits found")
    commit = git("cat-file", "commit", sha)
    require(not SECRET.search(commit), "Review sensitive content in commit metadata")
    metadata = commit.split("\n\n", 1)[0]
    require(not re.search(r"^parent ", metadata, re.M), "Only a single root commit can be published")
    require(metadata.count("@users.noreply.github.com>") == 2, "Use a GitHub noreply email")
    paths = []
    for record in git("ls-tree", "-rz", sha).strip("\0").split("\0"):
        meta, path = record.split("\t", 1)
        mode, kind, oid = meta.split()
        require(mode in {"100644", "100755"} and kind == "blob" and FILES.fullmatch(path),
                f"Unexpected public path or type: {path}")
        require(int(git("cat-file", "-s", oid)) < 10_000_000, f"Large file: {path}")
        text = run("git", "cat-file", "blob", oid)
        require("\0" not in text and not SECRET.search(text), f"Review sensitive content in {path}")
        paths.append(path)
    require("README.md" in paths and "planning/backlog.json" in paths, "Incomplete source tree")
    backlog = json.loads(git("show", sha + ":planning/backlog.json"))
    require(backlog.get("owner", OWNER) == OWNER and backlog.get("project", TITLE) == TITLE
            and backlog.get("repository", REPO.split("/")[1]) == REPO.split("/")[1],
            "Backlog target mismatch")
    items = validate(backlog["items"])
    return sha, paths, items


def labels(row):
    return [row["kind"].lower(), row["priority"], row["phase"]]


def issue_payload(row, issues):
    key = row["id"]
    lines = [f"<!-- signlab-platform:{key} -->", row["body"].strip()]
    if row["parent"]:
        lines.append(f"Parent epic #{issues[row['parent']]['number']}")
    if row["depends_on"]:
        lines.append("Depends on " + ", ".join(f"#{issues[d]['number']}" for d in row["depends_on"]))
    return {"title": f"[{key}] {row['title']}", "body": "\n\n".join(lines), "labels": labels(row)}


class GitHub:
    def __init__(self, apply=False):
        self.apply = apply
        self.last_write = 0

    def api(self, path, body=None, *, optional=False, read=False):
        if body is not None and not read:
            require(self.apply, "Dry run cannot make changes")
            time.sleep(max(0, 1.1 - (time.monotonic() - self.last_write)))
            self.last_write = time.monotonic()
        args = ["gh", "api", "--hostname", "github.com", path]
        if body is not None:
            args += ["--method", "POST", "--input", "-"]
        raw = run(*args, payload=body, optional=optional)
        return json.loads(raw) if raw else None

    def pages(self, path, optional=False):
        rows = []
        while True:
            separator = "&" if "?" in path else "?"
            page = self.api(path + separator + f"per_page=100&page={1+len(rows)//100}", optional=optional)
            if page is None:
                return None
            rows.extend(page)
            if len(page) < 100:
                return rows

    def gql(self, query, **variables):
        result = self.api("graphql", {"query": query, "variables": variables},
                          read=query.lstrip().startswith("query"))
        require(not result.get("errors"), "GraphQL error. Inspect GitHub permissions and retry.")
        return result["data"]

    def mutate(self, name, inputs, selection="clientMutationId"):
        typ = name[0].upper() + name[1:] + "Input!"
        query = f"mutation($i:{typ}){{{name}(input:$i){{{selection}}}}}"
        return self.gql(query, i=inputs)[name]

    def auth(self):
        raw = run("gh", "api", "--hostname", "github.com", "--include", "user")
        headers, body = raw.replace("\r\n", "\n").split("\n\n", 1)
        viewer = json.loads(body)
        require(viewer["login"].lower() == OWNER, f"Authenticate as {OWNER} on github.com")
        scope = re.search(r"^x-oauth-scopes:[ \t]*(.*)$", headers, re.I | re.M)
        scopes = {s.strip() for s in scope[1].split(",")} if scope else set()
        require("project" in scopes and scopes & {"repo", "public_repo"},
                "Use gh auth refresh -h github.com -s project,public_repo with a scoped OAuth login")
        return viewer["node_id"]

    def repository(self):
        repo = self.api(API, optional=True)
        if not repo:
            return None
        require(repo["full_name"].lower() == REPO and not repo["private"] and repo["has_issues"]
                and not repo["archived"] and not repo["fork"] and repo["permissions"]["admin"],
                "Target is not an active public repository under your control")
        q = 'query($id:ID!){node(id:$id){... on Repository{isEmpty defaultBranchRef{name target{oid}}}}}'
        state = self.gql(q, id=repo["node_id"])["node"]
        head = state["defaultBranchRef"]
        require(state["isEmpty"] or (head and head["name"] == "main"), "Unexpected remote branch")
        return repo["node_id"], None if state["isEmpty"] else head["target"]["oid"]

    def project(self, repo_id):
        cursor = None
        matches = []
        while True:
            result = self.gql("""query($after:String){viewer{projectsV2(first:50,after:$after){
                nodes{id title closed public url owner{... on User{login}} repositories(first:2){nodes{id}}}
                pageInfo{hasNextPage endCursor}}}}""", after=cursor)["viewer"]["projectsV2"]
            matches.extend(p for p in result["nodes"] if p["title"].casefold() == TITLE.casefold())
            if not result["pageInfo"]["hasNextPage"]:
                break
            cursor = result["pageInfo"]["endCursor"]
        if not matches:
            return None
        p = matches[0]
        require(len(matches) == 1 and not p["public"] and not p["closed"] and p["title"] == TITLE
                and p["owner"].get("login", "").lower() == OWNER
                and p["repositories"]["nodes"] == [{"id": repo_id}],
                "Conflicting project. Expected one private, open project linked only to the target.")
        return p

    def options(self, pid, configure):
        fields = self.gql("""query($id:ID!){node(id:$id){... on ProjectV2{fields(first:100){
          nodes{... on ProjectV2FieldCommon{id name}
          ... on ProjectV2SingleSelectField{options{id name color description}}}}}}}""", id=pid)
        existing = {f["name"]: f for f in fields["node"]["fields"]["nodes"]}
        lookup = {}
        for name, values in FIELDS.items():
            field = existing.get(name)
            require(not field or "options" in field, f"{name} is not a single select")
            options = field["options"] if field else []
            missing = [v for v in values if v not in {o["name"] for o in options}]
            if missing:
                require(configure, f"Missing options for {name}")
                choices = [dict(o, description=o["description"] or "") for o in options]
                choices += [dict(name=v, description=v, color="BLUE") for v in missing]
                if field:
                    self.mutate("updateProjectV2Field", dict(fieldId=field["id"], singleSelectOptions=choices))
                else:
                    self.mutate("createProjectV2Field", dict(projectId=pid, name=name,
                                dataType="SINGLE_SELECT", singleSelectOptions=choices))
            if field:
                lookup[name] = field["id"], {o["name"]: o["id"] for o in options}
        return self.options(pid, False) if configure else lookup

    def cards(self, pid):
        result = {}
        cursor = None
        while True:
            page = self.gql("""query($id:ID!,$after:String){node(id:$id){... on ProjectV2{
                items(first:50,after:$after){pageInfo{hasNextPage endCursor}
                nodes{id content{... on Issue{id}} fieldValues(first:50){nodes{
                  ... on ProjectV2ItemFieldSingleSelectValue{name field{... on ProjectV2FieldCommon{name}}}
                }}}}}}}""", id=pid, after=cursor)["node"]["items"]
            for card in page["nodes"]:
                if card["content"]:
                    result[card["content"]["id"]] = card["id"], {
                        v["field"]["name"]: v["name"] for v in card["fieldValues"]["nodes"] if "field" in v}
            if not page["pageInfo"]["hasNextPage"]:
                return result
            cursor = page["pageInfo"]["endCursor"]

    def sync_cards(self, pid, items, issues, configure):
        lookup = self.options(pid, configure)
        cards = self.cards(pid)
        for row in items:
            node = issues[row["id"]]["node_id"]
            card, current = cards.get(node, (None, {}))
            if not card:
                require(configure, f"Missing project item {row['id']}")
                card = self.mutate("addProjectV2ItemById", dict(projectId=pid, contentId=node),
                                   "item{id}")["item"]["id"]
            mutations, args = [], {}
            for name, (fid, choices) in lookup.items():
                value = row[name.lower()]
                if current.get(name) == value:
                    continue
                require(configure and (name not in current or (name == "Status" and current[name] == "Todo")),
                        f"Unexpected {name} on {row['id']}. Check the project before resuming.")
                args[name] = dict(projectId=pid, itemId=card, fieldId=fid,
                                  value={"singleSelectOptionId": choices[value]})
                mutations.append(f"{name}:updateProjectV2ItemFieldValue(input:${name}){{clientMutationId}}")
            if mutations:
                types = ",".join(f"${n}:UpdateProjectV2ItemFieldValueInput!" for n in args)
                self.gql("mutation(" + types + "){" + " ".join(mutations) + "}", **args)

    def issues(self, items, configure):
        available = {l["name"] for l in self.pages(API + "/labels")}
        for name in sorted({label for row in items for label in labels(row)} - available):
            require(configure, f"Missing label {name}")
            self.api(API + "/labels", dict(name=name, color={"P0": "b42318", "P1": "d97706",
                     "P2": "2563eb", "epic": "7544bb", "story": "007766"}.get(name, "57606a")))
        indexed = {}
        for issue in self.pages(API + "/issues?state=all"):
            match = re.match(r"^\[([ES]\d+)\]", issue["title"])
            if "pull_request" in issue:
                continue
            marker = re.match(r"<!-- signlab-platform:([ES]\d+) -->", issue["body"] or "")
            if not match and not marker:
                continue
            key = marker[1] if marker else match[1]
            require(key not in indexed, f"Duplicate issue ID {key}")
            indexed[key] = issue
        for row in items:
            key = row["id"]
            payload = issue_payload(row, indexed)
            if key not in indexed:
                require(configure, f"Missing issue {key}")
                print("Creating", key, flush=True)
                indexed[key] = self.api(API + "/issues", payload)
            issue = indexed[key]
            require(issue["title"] == payload["title"] and issue["user"]["login"].lower() == OWNER
                    and (issue["body"] or "").replace("\r\n", "\n").strip() == payload["body"].strip()
                    and set(payload["labels"]) <= {l["name"] for l in issue["labels"]},
                    f"Conflicting issue {key}. Resolve differences before resuming.")
        for row in items:
            if row["kind"] != "Epic":
                continue
            url = API + f"/issues/{indexed[row['id']]['number']}/sub_issues"
            children = self.pages(url, optional=True)
            if children is None:
                print("Native sub-issues unavailable. Parent references retained.", file=sys.stderr)
                return indexed
            present = {child["id"] for child in children}
            for child in items:
                if child["parent"] == row["id"] and indexed[child["id"]]["id"] not in present:
                    require(configure, f"Missing sub-issue link for {child['id']}")
                    self.api(url, dict(sub_issue_id=indexed[child["id"]]["id"]))
        return indexed

    def publish(self, sha, items):
        owner = self.auth()
        repo_id, head = self.repository() or (None, None)
        require(head in (None, sha), "Remote contains different work. Stopping without pushing.")
        project = self.project(repo_id)
        if not self.apply:
            print("Read-only preflight OK.", "Repository:", repo_id or "absent",
                  "Project:", project["url"] if project else "absent")
            return
        if not head:
            remote = URL + ".git"
            require(git("ls-remote", "--get-url", remote) == remote, "Git URL rewrite found")
            require(".pushinsteadof" not in git("config", "--list", "--name-only").lower(),
                    "Git push URL rewrite found")
            if not repo_id:
                self.api("user/repos", dict(name=REPO.split("/")[1], private=False, auto_init=False))
                repo_id, current = self.repository()
                require(not current, "Expected an empty repository")
            git("-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential",
                "-c", "push.followTags=false", "push", "--recurse-submodules=no",
                remote, sha + ":refs/heads/main")
        require(self.repository() == (repo_id, sha), "Remote main verification failed")
        if not project:
            self.mutate("createProjectV2", dict(ownerId=owner, repositoryId=repo_id, title=TITLE))
            project = self.project(repo_id)
        require(project, "Project creation not visible yet. Retry to resume.")
        pid = project["id"]
        issues = self.issues(items, True)
        self.sync_cards(pid, items, issues, True)
        require(self.repository() == (repo_id, sha) and self.project(repo_id) == project,
                "Repository or project verification failed")
        self.sync_cards(pid, items, self.issues(items, False), False)
        print("Verified", URL, project["url"], len(items), "issues and cards")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--apply", action="store_true")
    mode.add_argument("--check", action="store_true")
    parser.add_argument("--commit")
    args = parser.parse_args()
    if args.apply and not args.commit:
        parser.error("--apply requires --commit FULL_SHA")
    sha, paths, items = snapshot(args.commit)
    print(URL, sha, *paths, sep="\n")
    print(len(items), "public issues and a private project named", TITLE)
    if args.check or args.apply:
        GitHub(args.apply).publish(sha, items)
    else:
        print("Offline dry run. No network requests.")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, ValueError, KeyError, TypeError, OSError, subprocess.TimeoutExpired) as error:
        sys.exit(f"Stopped: {error}")
