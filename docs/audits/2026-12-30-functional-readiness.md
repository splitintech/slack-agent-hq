# slack-agent-hq functional readiness audit

30 December 2026 · Reviewed `main` at [f45f436f3c](https://github.com/splitintech/slack-agent-hq/commit/f45f436f3cc7a5528cf81e688787ad3d7e8482a0).

**The self-hosted router passes local routing tests. Real Slack and agent-provider operation still needs acceptance.**

Node router and specialist processes assign a project to its Slack channel and thread. The operator supplies Slack app permissions, event delivery and credentials for any external agent tooling.

## User workflows and backend coverage

| Workflow | Evidence at this revision | Remaining boundary |
| --- | --- | --- |
| Select a route | The protocol fixtures and service tests passed. The workspace guide defines the Slack apps and project routing configuration. | Verify one authorised event arrives, routes to the intended domain and produces exactly one reply in its thread. |
| Dispatch a specialist | The project supports configured agents and tool integrations. A local router decision does not provision the selected external agent. | Complete one real specialist task with a durable result. Exercise reconnect, replay and a temporarily unavailable agent. |

## Verification record

| Check | Entry point | Observed result |
| --- | --- | --- |
| tests | `npm test` | Passed · 60 passed (60) |

GitHub reported **success** on the reviewed commit.

- [check (22)](https://github.com/splitintech/slack-agent-hq/actions/runs/51585750985/job/159438591812) — success.
- [check (24)](https://github.com/splitintech/slack-agent-hq/actions/runs/51585750985/job/159438591345) — success.

## Distribution and hosted evidence

GitHub listed no published release for this repository at the time of review. The source revision is identified above.

The [public engineering page](https://www.splitin.net/engineering/open-internal-tools/slack-agent-hq) returned HTTP 200 with Vercel’s `react-request-ssr` response header and a heading in the original HTML. This checks the product page. The workflow results above describe the executable itself.

## Acceptance still open

Run a test workspace event from receipt through specialist completion, correlate the Slack timestamps and verify replay preserves a single thread.

## Reviewed source

- [docs/WORKSPACE_SETUP.md](https://github.com/splitintech/slack-agent-hq/blob/f45f436f3cc7a5528cf81e688787ad3d7e8482a0/docs/WORKSPACE_SETUP.md)
- [docs/HANDOFF.md](https://github.com/splitintech/slack-agent-hq/blob/f45f436f3cc7a5528cf81e688787ad3d7e8482a0/docs/HANDOFF.md)
- [scripts/phase0.test.ts](https://github.com/splitintech/slack-agent-hq/blob/f45f436f3cc7a5528cf81e688787ad3d7e8482a0/scripts/phase0.test.ts)
- [apps/router/package.json](https://github.com/splitintech/slack-agent-hq/blob/f45f436f3cc7a5528cf81e688787ad3d7e8482a0/apps/router/package.json)
- [scripts/start-all.ts](https://github.com/splitintech/slack-agent-hq/blob/f45f436f3cc7a5528cf81e688787ad3d7e8482a0/scripts/start-all.ts)
