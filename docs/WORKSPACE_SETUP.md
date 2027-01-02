# Workspace setup (any Slack team)

This product is not SplitIn-only. Point `config/*.yaml` at **your** channels and bot IDs.

## 1. Slack CLI

```zsh
# already installed at ~/.slack/bin/slack on this machine (v4.6.0)
curl -fsSL https://downloads.slack-edge.com/slack-cli/install.sh | bash
~/.slack/bin/slack login
~/.slack/bin/slack auth list
```

Paste `/slackauthticket …` in the workspace you want, then `slack login --ticket … --challenge …`.

## 2. Vendor members (install, do not rebuild)

| Member | Install |
|---|---|
| `@Cursor` | [Cursor Slack](https://cursor.com/docs/integrations/slack) — Cloud Agents. Confirm with `@Cursor help`. |
| `@Claude` | Claude Tag (Team/Enterprise). Legacy Claude in Slack retired 3 Aug 2026. |
| `@Codex` | ChatGPT settings → Codex Slack app. |
| `@ChatGPT` | Workspace agent / Slack Code when the seat is live. |

Invite them into each domain channel. Set `@Cursor settings` per channel (default repo). Add Cloud Agent routing rules (keyword → repo) in the Cursor dashboard.

## 3. Specialist Slack apps (this folder)

Create five apps from the YAML in `manifests/` (api.slack.com → Create New App → From a manifest), or `slack create` then paste the manifest:

- `router.yaml` → `@router`
- `triage.yaml` → `@triage`
- `ci.yaml` → `@ci`
- `inbox.yaml` → `@inbox` (optional)
- `watchdog.yaml` → `@watchdog`

Enable Socket Mode on each. Copy Bot User OAuth Token, Signing Secret, App-Level Token, and Bot ID into `.env`.

Fill `config/agents.yaml` `slack_user_id` values so mentions are `<@U…>` instead of plain text.

## 4. Channels

```zsh
npm run bootstrap -- --dry-run
# with SLACK_BOT_TOKEN set (and without --dry-run) this creates:
# #intake #eng #ops-legal #ops-inbox #incidents #ideate #agent-hq-test
```

First SplitIn install can remap ids in a private `config/domains.yaml` (`mates`, `payments`, …). Other orgs keep the generic names.

Pin `docs/HANDOFF.md` in domain channels. Bootstrap pins the ideate one-pager plus `@ChatGPT` `@Codex` `@Cursor` `@Claude` instructions in `#ideate`. Re-copy `config/examples/*.yaml` if your private `config/` predates the ideate LOOP.

If you already installed, merge the `ideate` domain and `loops.yaml` `ideate` / `budgets` / `nags` / `crons` keys from examples, then reinstall the router Slack app from `manifests/router.yaml` so `/loop` `/audit` `/done` `/ack` `/job` `/budget` exist.

## 5. Integrations, loops, and Cursor automations

Add GitHub, Pencil, Railway, or any later MCP/CLI/API as a **row** in `config/integrations.yaml` (copy from `config/examples/integrations.yaml`).

- Webhook kinds listen on `path` (e.g. GitHub `https://<host>:3000/hooks/github`, Railway `/hooks/railway`). Put the secret name in `secret_env` and the value in `.env`.
- MCP/CLI/API kinds do not get a Slack member. Install them on the agents listed in `attach_to` (`@Cursor`, `@Claude`, …) and keep follow-up in the project thread.
- Cursor Dashboard → Slack automations for repetitive **coding** only. List each automation in `config/loops.yaml` so it does not double-fire with a webhook.
- `@triage` cron comes from `loops.yaml` (default 09:00).

## 6. First thread

In `#agent-hq-test`: `/project eng Landing CTA regression`

Then reply `NEXT: @Claude`. `@router` must mention Claude in **that** thread.

In `#ideate`: `/loop auto PWA desktop with Deno` (or just post the idea). `@ChatGPT` is first. Pins: [docs/pins/](pins/).

## 7. Optional CLI specialists in project threads

1. Start with two disposable project channels in a workspace you administer. Install the router and inbox apps from their manifests. Enable Socket Mode, install the updated apps, confirm the inbox subscription to `app_mention`, and invite both bots into each test channel. Export the router variables and the `INBOX_SLACK_BOT_TOKEN`, `INBOX_SLACK_APP_TOKEN` and `INBOX_SLACK_SIGNING_SECRET` variables from `env.example`.
2. Copy `config/examples/specialists.example.yaml` to `config/specialists.yaml`. Set the workspace ID and the exact channel IDs in both `domains.yaml` and `specialists.yaml`. List the Slack user IDs allowed to run jobs in each channel. Keep the profile, `.env` and the SQLite database on the operator host with access limited to operators. Use the same `PROJECT_DB_PATH` for the router and inbox.
3. Configure the fixed CLI path, arguments and timeout (100–30,000 ms) for each allowed specialist. Start with the sample `jq` routes and harmless test input. Replace `/usr/bin/jq` if needed and enable each test specialist. The child receives one JSON object on stdin with `job_id`, `project_id`, `domain` and `task`. Exit zero and write the result to stdout. The worker uses a temporary working directory and a minimal environment. The operator owns the executable and wrapper and must enforce any required filesystem or network sandbox.
4. Run `npm run phase0` and start the apps with `npm start`. If running inbox separately, use `npm run start:inbox` while the router is already running. In each channel, create a project with `/project <domain> <title>`. In its thread, a listed human sends `@inbox run <task>`. The reply includes a stable job ID and the execution status. An unrecognized request in an approved channel receives usage guidance. A mention without an open matching project receives instructions for opening one. Bot events, Slack Connect events and unauthorized users or channels are ignored.
5. Run `npm run inbox:jobs -- list` or `npm run inbox:jobs -- list <job-id>`. Compare the project, source message and parent timestamps, job ID, result, delivery status and reply timestamp. A saved specialist result and a confirmed Slack delivery are independent. A restarted worker resumes queued jobs. An expired running job is marked interrupted and needs review before a human submits it again.
6. Install with a second operator using a fresh profile and database. Have them run both routes, remove one credential to observe Phase 0 or startup diagnostics, then restore it. Disable one specialist and restart inbox to verify the other route still works. Stop standalone inbox with Ctrl-C or SIGTERM. After the trial, revoke test tokens and remove the test app installations or subscriptions from the workspace.

### Recover a reply after a lost receipt

When sending may have succeeded and Slack's acknowledgement is missing, the worker checks the original thread for its own job marker. It keeps the row in `sending` when it has no positive match. Configure `INBOX_SLACK_HISTORY_TOKEN` if the bot credential cannot read the thread. Use a workspace-matched credential with the needed history scope and access to the two channels. [Slack conversations.replies](https://docs.slack.dev/reference/methods/conversations.replies/)

If Slack returns a rate limit or the history credential lacks access, the row remains visible in `inbox:jobs`. Verify the original thread first. To retry an absent reply, stop the inbox worker, allow its current check window (at most 60 seconds) to expire, and run `npm run inbox:jobs -- retry-reply <job-id> --confirmed-absent`. Start the worker to deliver the saved result in the same thread. The retry queues delivery of the existing result.
