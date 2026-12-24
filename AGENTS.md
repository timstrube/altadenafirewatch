# Working rules for this repo

This is altaready.info, a public wildfire early-warning site. These rules are for every coding agent. Read [README.md](README.md) first; it describes how the site works.

Work is planned in [docs/planner/LEDGER.md](docs/planner/LEDGER.md). If you are the T3 Code planner thread, follow [docs/planner/T3-PLANNER.md](docs/planner/T3-PLANNER.md). If a planner gave you a job, your prompt sets the scope and these rules still apply.

## Safety rule

Missing or failed data must never look like an all-clear, either on the page or in the backend. Any change near the scoring or the failure states needs a test that checks it.

## Branches and merging

- Work on a branch and open a pull request. Never commit or push to `main`.
- Only the planner merges, under "Merging" in the planner instructions. Implementers and reviewers never merge, and nobody turns on auto-merge.

## Deploying

- **Merging to `main` puts the website live** on altaready.info through Cloudflare Workers Builds, usually within a minute. Other branches only build a preview.
- `worker/` is the data backend (firewatch-api). It is NOT deployed by a merge. Never deploy it, and never run `wrangler` at all; Cloudflare runs it.
- The backend deploys only when the `backend-live` branch moves, and each move needs Tim's yes. Only a planner moves it, and only forward to a commit already on `main`. Implementers and reviewers never push it. Full rules: "Backend deploys" in [docs/planner/T3-PLANNER.md](docs/planner/T3-PLANNER.md).
- **Every file in this repo is published on the website unless `.assetsignore` lists it.** When you add a file or folder that isn't part of the page, add it there in the same change.

## Before every push that touches `index.html` or `worker/`

Run both test suites. All tests must pass, and report the results:

```
node tests/fail-states.mjs
node worker/test/feeds.mjs
```

They need only Node 22+ and Google Chrome. There are no packages to install.

GitHub also runs both suites on every pull request (the "Tests" check). It must be green on the PR's final commit.

## Public repo

Everything here is public: code, docs, commit messages, pull requests and comments. Never include personal contact details, keys, secrets, or details of Tim's computers, clients or other projects. Commit with the GitHub noreply address, never a personal email.

## Talking to Tim

Tim is not a developer. Explain changes in plain language.
