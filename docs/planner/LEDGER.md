# Ledger: what's decided and what's next

The planner's one-page list of work and its status. The T3 planner updates it in the same PR as the work, or in a small docs PR. An item without a slot is raised with Tim, never dropped. **This file is public.**

**Statuses:** Done · In progress · Next · Ask Tim · Parked · Needs its own plan

Last updated: December 24, 2026, by the T3 planner.

## Where things stand

- **Website:** live and matching `main`.
- **Backend:** live and identical to `worker/src/worker.js`, last deployed December 17.
- **Merged, not deployed:** nothing.
- **Tests on December 24:** page 34 of 34, backend 26 of 26.

## Candidates, in suggested order

AR-1 is done. Tim picks the next item.

| Item | Status | Detail |
| --- | --- | --- |
| **AR-1:** run both test suites automatically on every pull request | Done, December 24, 2026 | The "Tests" check runs both suites on every pull request and every push to `main`. Shown red on a deliberately broken test and green on the final commit in PR #3. Recommended: Tim makes it a required check |
| **AR-6:** a dependable way to deploy the backend | In progress: rules and settings merged; connection and test deploy by the lead planner | Proposed: connect the backend to GitHub through Cloudflare Workers Builds, deploying only from a separate `backend-live` branch, so merging to `main` still never deploys it and each deploy still needs Tim's yes. Tim does a one-time setup in the Cloudflare dashboard |
| **AR-2:** self-host the font | Ask Tim; small | Removes the page's last Google request, so it also loads if Google Fonts doesn't |
| **AR-3:** a visitor's wrong device clock | Ask Tim; small | The page judges "older than 45 minutes" by the visitor's own clock, so a clock that's off can hide or falsely trigger the stale-data warning |
| **AR-4:** turn on the backend's logs | Ask Tim; a Cloudflare setting | Makes the next source failure easier to diagnose |
| **AR-5:** choose an open-source license | Ask Tim | The repo is public but has no license, so others can't formally reuse it |

## Later

| Item | Status | Detail |
| --- | --- | --- |
| Outage notifications: tell Tim when the backend or a source stops working | Needs its own plan | Must not depend on an AI assistant running scheduled checks (Tim) |

## Standing decisions

| Decision | Date |
| --- | --- |
| The backend deploys only from `backend-live`, with Tim's yes each time | December 24, 2026 |
| Work runs through T3 Code, with a T3 planner; the lead planner stays on claude.ai | December 24, 2026 |
| The planner merges, under "Merging" in [T3-PLANNER.md](T3-PLANNER.md). Tim is told about every merge and what it changes. Replaces committing straight to `main` | December 24, 2026 |
| Missing or failed data never looks like an all-clear | Standing |
| An active evacuation is always Critical; an active Red Flag Warning is always at least High | October 2026 |
| Evacuations count whatever their cause | November 2026 |
| The clay design with the site's own colors is the live design. No separate demo page | October 2026 |
| Public repo, with no personal contact details | Standing |
