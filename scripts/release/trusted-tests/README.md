# Trusted tests

What is needed for the separate repository `square-ump-trusted-tests`. It tests a release with **main's** tests, from a place the
release's author cannot write to. **In use since 30 December 2026.** Only the owner can write to it. How it was made:

1. GitHub, New repository, `square-ump-trusted-tests`, public, with a README. No secrets, no collaborators, no apps.
2. Add file, Upload files: `run.sh`, `verdict.mjs`. Then Add file, Create new file, name it `.github/workflows/trusted-tests.yml` and paste `trusted-tests.yml`.
3. Settings, Actions, General: read-only workflow permissions; no approving of pull requests.
4. Try it: Actions, Trusted tests, Run workflow, with the full commit `staging` is at.

**Reading it.** YES: main's own expectations still hold. LOOK: some no longer pass; each is an agreed change or a lost rule. NO: do not release.
It is needed when the Release guard lists tests, workflows, permissions or migrations; *Release evidence* then stays red until the owner has run it. The commit it names must be the pull request's newest. Leave the box for main as it is.
The database's tests stop at their first difference. When that is an agreed change, the rest did not run: ask Claude for the rest with only the test's data adapted, as was done for pull request 23.

**Changing it.** Only the owner copies a newer version of these files over, after reading the difference. To undo: delete the repository, and with it the need for it in `scripts/release/evidence.mjs`, or no such release can pass.
