# Trusted tests

What is needed for the separate repository `square-ump-trusted-tests`. It tests a release with **main's** tests, from a place the
release's author cannot write to. **Not set up yet: only the owner can make the repository.**

1. GitHub, New repository, `square-ump-trusted-tests`, public, with a README. No secrets, no collaborators, no apps.
2. Add file, Upload files: `run.sh`, `verdict.mjs`. Then Add file, Create new file, name it `.github/workflows/trusted-tests.yml` and paste `trusted-tests.yml`.
3. Settings, Actions, General: read-only workflow permissions; no approving of pull requests.
4. Try it: Actions, Trusted tests, Run workflow, with the full commit `staging` is at.

**Reading it.** YES: main's own expectations still hold. LOOK: some no longer pass; each is an agreed change or a lost rule. NO: do not release.
Use it when the Release guard lists tests, workflows, permissions or migrations. The commit it names must be the pull request's newest.

**Changing it.** Only the owner copies a newer version of these files over, after reading the difference. To undo: delete the repository; nothing depends on it.
