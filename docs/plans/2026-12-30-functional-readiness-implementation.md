# slack-agent-hq implementation and acceptance plan

30 December 2026 · Proposed work · [Functional readiness audit](https://github.com/splitintech/slack-agent-hq/blob/b15569382f6b01bcc06578ed0e28af76e756b028/docs/audits/2026-12-30-functional-readiness.md) · [Planning baseline](https://github.com/splitintech/slack-agent-hq/commit/b15569382f6b01bcc06578ed0e28af76e756b028).

**Starting point.** The self-hosted router passes local routing tests. Real Slack and agent-provider operation still needs acceptance.

**Accountable roles.** Slack router maintainer owns event delivery and routing. The Slack workspace owner grants test permissions. The chosen specialist owner verifies agent completion.

**Prepare before starting.** Use a disposable channel, two known project/domain mappings, a consenting test bot and one configured specialist able to return a harmless result.

## Remaining audit items

| Audited workflow | Open work recorded in the audit | Steps |
| --- | --- | --- |
| Select a route | Verify one authorised event arrives, routes to the intended domain and produces exactly one reply in its thread. | 1, 2, 4, 5 |
| Dispatch a specialist | Complete one real specialist task with a durable result. Exercise reconnect, replay and a temporarily unavailable agent. | 2, 3, 4, 5 |

## Implementation sequence

### 1. Define the expected route table

Run fixture decisions for the two projects and inspect the configured domain labels, channel and thread ownership. Give each synthetic request a stable correlation ID.

**Acceptance.** Each supported message pattern maps to the intended project and specialist, and an unknown pattern has an explicit fallback.

### 2. Complete Slack app installation

Configure the documented apps, event delivery, channel membership and accepted event types in the test workspace. Send one real user event and inspect how the router associates the parent timestamp and thread replies.

**Acceptance.** One request is acknowledged and creates or selects one correct thread. The bot’s own response is not routed as a new user task.

### 3. Trace the external specialist round-trip

Dispatch a scoped fixture task to one configured live agent or CLI and follow its job ID through the inbox and resulting Slack message. Repeat per other advertised specialist integration before assigning it ready status.

**Acceptance.** An operator can link the original timestamp, specialist job ID, final result and one reply in the same thread.

### 4. Qualify replay and downtime

Replay a previously delivered event, disconnect and reconnect the Slack receiver, restart the router and temporarily withdraw a specialist. Use per-event state or reconciliation to fix duplicate replies and stranded jobs exposed by the trial.

**Acceptance.** A retry produces one intended reply, outstanding jobs remain discoverable, and reconnect does not cross-post between test projects.

### 5. Hand over the installation

Have a second operator install the tested workspace profile and verify routing, logs, missing credentials and the shutdown path. Remove test subscriptions or credentials after the trial.

**Acceptance.** The operator can tell a routing success from an external job success and can disable an unavailable specialist without dropping unrelated projects.

## Verification

- Run local routing and protocol fixtures. `npm test`.
- Check router packages. `npm run typecheck`.
- Exercise the documented configuration checks using the test workspace. `npm run phase0`.

## Recovery and handoff

Suspend the affected route, preserve the underlying event/job IDs and reconcile existing replies before replaying any message. Keep channel mappings and credential revocation under the workspace owner.

## Source and test references

- [docs/WORKSPACE_SETUP.md](https://github.com/splitintech/slack-agent-hq/blob/b15569382f6b01bcc06578ed0e28af76e756b028/docs/WORKSPACE_SETUP.md)
- [docs/HANDOFF.md](https://github.com/splitintech/slack-agent-hq/blob/b15569382f6b01bcc06578ed0e28af76e756b028/docs/HANDOFF.md)
- [scripts/phase0.test.ts](https://github.com/splitintech/slack-agent-hq/blob/b15569382f6b01bcc06578ed0e28af76e756b028/scripts/phase0.test.ts)
- [apps/router/package.json](https://github.com/splitintech/slack-agent-hq/blob/b15569382f6b01bcc06578ed0e28af76e756b028/apps/router/package.json)
- [scripts/start-all.ts](https://github.com/splitintech/slack-agent-hq/blob/b15569382f6b01bcc06578ed0e28af76e756b028/scripts/start-all.ts)
