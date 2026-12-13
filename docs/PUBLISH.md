# Publish the initial SignLab Platform plan

This one-time tool targets **peterbucci/signlab-platform** on GitHub.com. The
repository, labels, issue titles and bodies will be public. Only the linked,
user-owned **SignLab Platform** project board is private. The tool never
pushes branches to the original SignLab repository.

Use Python 3.10+, Git and GitHub CLI (`gh`). Run these commands in PowerShell
from the new project's root. If you extracted a source archive without
`.git`, initialize it once in a clean directory first. Skip this block for an
existing Git checkout.

```powershell
git init -b main
git add -- .gitignore .gitattributes README.md NOTICE.md experiments.html docs legacy/runs.js planning/backlog.json tools tests
git diff --cached --stat
git -c user.name=peterbucci -c user.email=19158364+peterbucci@users.noreply.github.com commit -m "Start SignLab Platform"
```

## Review without making changes

```powershell
python -B -m unittest discover -s tests
python -B tools/publish.py
git show --format=fuller HEAD
gh auth status --hostname github.com
python -B tools/publish.py --check
```

The default command validates the single root commit on main and checks the
backlog offline. Review every file and commit metadata before publication.
The allowlist and checks for common tokens and personal paths cannot find
every secret. Keep all private artifacts outside the checkout.

`--check` makes read-only requests to verify the active account, OAuth scopes,
repository and project identity. Use the `peterbucci` account. If needed, run
`gh auth login --hostname github.com` and
`gh auth refresh --hostname github.com -s project,public_repo`. A token with
`repo` instead of `public_repo` also works. Tokens without advertised OAuth
scopes fail this preflight.

## Publish and verify

Use the full SHA printed by the dry run in place of `REVIEWED_SHA`.

```powershell
python -B tools/publish.py --apply --commit REVIEWED_SHA
```

The command creates a public repository if absent and pushes only that
commit to an empty repository. An identical remote main allows resuming.
It creates GitHub issues from `planning/backlog.json`, adds reference links
and native sub-issues where available, and sets Status, Priority, Phase,
Effort and Kind on project items. GitHub's default status options are
preserved. The tool reads back issues, labels, links, field values and
visibility before reporting success.

Run one copy at a time. If interrupted or rate limited, wait for GitHub to
finish processing and repeat the same apply command. Existing changes
remain in place. A mismatched commit, conflicting project, edited managed
issue, or unexpected field value stops the bootstrap for review. After
bootstrapping, manage ongoing changes directly on GitHub.
