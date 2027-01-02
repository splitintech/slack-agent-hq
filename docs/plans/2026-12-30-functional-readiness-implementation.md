# slack-agent-hq implementation and acceptance plan

30 December 2026 · Implementation and acceptance · [Functional readiness audit](https://github.com/splitintech/slack-agent-hq/blob/b15569382f6b01bcc06578ed0e28af76e756b028/docs/audits/2026-12-30-functional-readiness.md) · [Planning baseline](https://github.com/splitintech/slack-agent-hq/commit/b15569382f6b01bcc06578ed0e28af76e756b028).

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

## Qualification on 1 January 2027

| Step | Implementation and evidence | Remaining live acceptance |
| --- | --- | --- |
| 1. Route table | An optional workspace profile binds the router project's configured domain, exact channel ID, requesters and CLI specialist. The two-project fixture checks an unknown action, an unrelated thread, an unauthorized user and an unrelated channel. Receipts carry stable job IDs derived from workspace, channel and message timestamp. | The workspace owner supplies the disposable workspace and channel mappings. |
| 2. Slack installation and events | The fixture exercises signed HTTP Events API requests through Bolt and opens both project threads through the router's actual slash-command handler. It rejects a bad signature, ignores bot mentions and preserves the original channel and thread. Production Socket Mode is documented. | Install the two apps in Slack and qualify a Slack-delivered mention and the socket connection. |
| 3. Specialist completion | The inbox runs an operator-configured subprocess with JSON stdin, bounded runtime and output, and a fixed executable and argument vector. The fixture compares the Slack event ID and message timestamp, project ID, job ID, stored result and single original-thread reply timestamp. | The workspace owner and specialist owners qualify the external integrations they enable, including each vendor separately. |
| 4. Recovery | The fixture kills the inbox process after Slack accepts a post with a lost receipt, restarts the router receiver and inbox, and replays both the same event and the same message under a different event ID. The worker reconciles the existing reply in the original thread. An unavailable executable yields a recorded status while the other project still runs. | Exercise disconnect and reconnect against Slack Socket Mode and the chosen workspace's history scope. |
| 5. Handoff | The protocol test repeats in a fresh configuration and database under a second fixture identity. The operator can inspect the local receipts, disable a specialist, stop the worker and reconcile ambiguous replies using the [installation and recovery guide](../WORKSPACE_SETUP.md#7-optional-cli-specialists-in-project-threads). | A second human operator completes the disposable workspace install and revokes trial credentials. |

The intake route also completed with an offline Qwen2.5 1.5B Instruct specialist served by llama.cpp on loopback. The fixture sent a synthetic record with quantity 5, recorded `Intake: 5` under `inbox-cec65bf3775b31211610db95`, and verified one reply in the original project thread. The cold CPU request hit the wrapper deadline. The warmed run completed within the configured 30-second specialist limit.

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
