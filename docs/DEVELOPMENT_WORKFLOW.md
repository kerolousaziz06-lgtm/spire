# Development workflow (permanent)

This is the owner's standing instruction for every development session, including Claude worktree sessions. It is tracked in the
repository so that a session started in any worktree can read it. The owner's local `CLAUDE.md` (gitignored, in the original folder)
carries the same section.

## After every completed development phase

1. **Commit** all verified changes. Verified means every `verify:*` suite, every `browser:*` suite, `npx tsc -b` and `npm run build` pass.
2. **Push to the existing GitHub feature branch**, fast-forward only. Run `git fetch`, confirm
   `git merge-base --is-ancestor origin/<branch> HEAD`, then `git push origin HEAD:refs/heads/<branch>`. Never force-push.
3. **Confirm remote CI passes** on the pushed commit (`gh run list`, `gh run watch`). A phase is not done before this.
4. **Update the owner's original local folder** (`/Users/keroaziz/Downloads/spire`) to that verified commit, using the dedicated local
   preview branch `preview/latest-verified`. The feature branch is normally checked out in another worktree, so it cannot be
   checked out in the original folder; the preview branch can.
   - First run `git status --porcelain` there. If anything is modified, staged or untracked (ignored files such as `CLAUDE.md`,
     `node_modules` and `dist` do not count), **stop and tell the owner**. Never overwrite uncommitted work. Never use
     `git reset --hard`, `git checkout -- .`, `git clean`, or a bare `git stash`.
   - `git fetch origin`. If the branch does not exist: `git switch -c preview/latest-verified origin/<feature-branch>`. Otherwise
     `git switch preview/latest-verified && git merge --ff-only origin/<feature-branch>`. If the fast-forward is refused, stop and report.
   - Run `npm install` if `package.json` or `package-lock.json` changed.
5. **Verify that `npm run dev` from that folder serves the latest version.** Start it on a free port, fetch a source file that
   contains something new in this phase (for example `curl -s http://localhost:<port>/src/<changed file>` and look for the new text),
   confirm `git rev-parse HEAD` equals the verified commit, then stop only the server you started.

## Hard limits until the owner explicitly authorizes the final release

- Do **not** merge into `main`, and do not move the local `main` branch.
- Do **not** publish financial datasets or trigger a production data refresh.
- Do **not** update the Vercel production deployment. Production follows `main`; pushing a feature branch makes only a preview build.
- Do not start the next phase unless asked. Stop after the phase requested.

## Reporting

Every phase report states the status of each step: commit, push, CI run id, the original folder's commit, and the dev server check.

## Why a preview branch

A branch can be checked out in only one worktree. Claude sessions work in worktrees under `.claude/worktrees/`, each on its own branch,
so the owner's original folder (on `main`) cannot also check out the feature branch. `preview/latest-verified` is a local branch that
only ever fast-forwards to the verified feature branch commit. It is never pushed and never merged into `main`.
