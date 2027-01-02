import { App, HTTPReceiver, SocketModeReceiver, type AppOptions } from "@slack/bolt";
import { WebClient } from "@slack/web-api";
import { fileURLToPath } from "node:url";
import { loadHqConfig, ProjectStore } from "@slack-agent-hq/protocol";
import { replyThread, startMentionBot } from "@slack-agent-hq/runtime";
import { loadDotEnv } from "../../../scripts/load-env.ts";
import { inboxDbPath, inboxRoot, loadInboxProfile } from "./profile.ts";
import { InboxStore } from "./store.ts";
import { InboxWorker } from "./worker.ts";

export async function startInbox(options: { clientOptions?: AppOptions["clientOptions"]; httpPort?: number } = {}) {
  const token = process.env.INBOX_SLACK_BOT_TOKEN ?? "";
  const signingSecret = process.env.INBOX_SLACK_SIGNING_SECRET ?? "";
  const appToken = process.env.INBOX_SLACK_APP_TOKEN ?? "";
  const configuredHistoryToken = process.env.INBOX_SLACK_HISTORY_TOKEN;
  const config = loadHqConfig(inboxRoot);
  const profile = loadInboxProfile(config);
  if (!profile) {
    const app = startMentionBot({
      name: "inbox",
      config,
      token,
      signingSecret,
      appToken,
      botId: process.env.INBOX_SLACK_BOT_ID ?? "",
      onMention: async ({ event, client }) => {
        await replyThread(
          client,
          event.channel,
          event.thread_ts || event.ts,
          [
            "Inbox v1: I am a taggable specialist, not Gmail/Zoho themselves.",
            "Connect Gmail or Zoho as Slackbot MCP tools (remote HTTP MCP + `mcp:connect`), then promote the result with `/project inbox <subject>` or POST `/hooks/inbox`.",
            "Keep the follow-up in this project thread. Do not open a thread per mailbox.",
          ].join("\n"),
        );
      },
    });
    const receiver = await app.start();
    console.log("@inbox listening (intake guidance)");
    return { app, receiver, stop: () => app.stop() };
  }

  if (!token || (!appToken && !signingSecret)) {
    throw new Error("@inbox needs a bot token and either an app token for Socket Mode or a signing secret for HTTP");
  }
  const clientOptions = {
    ...options.clientOptions,
    timeout: 3000,
    retryConfig: { retries: 0 },
    rejectRateLimitedCalls: true,
  };
  const slack = new WebClient(token, clientOptions);
  const identity = await slack.auth.test();
  if (identity.team_id !== profile.team_id || !identity.user_id || !identity.bot_id) {
    throw new Error("@inbox bot credentials do not match the configured workspace identity");
  }
  let historyToken: string | undefined;
  if (configuredHistoryToken) {
    const historyIdentity = await slack.auth.test({ token: configuredHistoryToken }).catch(() => undefined);
    if (historyIdentity?.team_id === profile.team_id) historyToken = configuredHistoryToken;
    else console.error("@inbox could not validate the optional history credential for this workspace");
  }

  const projects = new ProjectStore(inboxDbPath());
  const inbox = new InboxStore(inboxDbPath());
  const botUser = identity.user_id;
  const botId = identity.bot_id;
  const worker = new InboxWorker({ profile, inbox, projects, slack, botUser, botId, historyToken });
  const receiver = appToken
    ? new SocketModeReceiver({
        appToken,
        processEventErrorHandler: async ({ logger }) => {
          logger.error("@inbox could not accept the event");
          return false;
        },
      })
    : new HTTPReceiver({ signingSecret });
  const app = new App({
    receiver,
    clientOptions,
    authorize: async (_source, body) => {
      // Bolt acknowledges Events API requests before calling listeners. Record the
      // request during authorization so the receipt survives an immediate exit.
      if (body && "event" in body && body.event?.type === "app_mention") {
        worker.accept({ ...body, event: body.event });
      }
      return { botToken: token, botUserId: botUser, botId };
    },
  });
  app.error(async (error) => { throw error; });
  app.event("app_mention", async () => { worker.wake(); });

  try {
    const listener = await (appToken ? app.start() : app.start({ port: options.httpPort ?? 3001, host: "127.0.0.1" }));
    worker.start();
    console.log(`@inbox specialist worker listening for ${profile.routes.length} configured route(s)`);
    return {
      app,
      receiver: listener,
      stop: async () => {
        await app.stop();
        await worker.stop();
        inbox.close();
        projects.close();
      },
    };
  } catch (error) {
    inbox.close();
    projects.close();
    throw error;
  }
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  loadDotEnv(inboxRoot);
  startInbox().then(({ stop }) => {
    function shutdown() {
      void stop().catch(() => {
        console.error("@inbox shutdown failed");
        process.exitCode = 1;
      });
    }
    process.once("SIGTERM", shutdown);
    process.once("SIGINT", shutdown);
  }).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
