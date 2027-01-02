import { spawn, type ChildProcess } from "node:child_process";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { loadHqConfig, ProjectStore } from "@slack-agent-hq/protocol";
import { createRouterApp } from "../../router/src/app.ts";
import { inboxRoot } from "./profile.ts";
import { InboxStore } from "./store.ts";

const team = "TFIXTURE";
const engineering = "CENGINEERING";
const intake = "COPERATIONS";
const signingSecret = "fixture-signing-secret";

type Post = { channel: string; thread_ts?: string; text: string; metadata?: string; ts: string };

const url = (server: Server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

async function signedPost(endpoint: string, body: unknown, signed = true) {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  const now = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", signed ? signingSecret : "invalid")
    .update(`v0:${now}:${raw}`).digest("hex");
  return fetch(endpoint, {
    method: "POST",
    body: raw,
    headers: {
      "content-type": typeof body === "string" ? "application/x-www-form-urlencoded" : "application/json",
      "x-slack-request-timestamp": now,
      "x-slack-signature": `v0=${signature}`,
    },
  });
}

it.each(["first install", "repeat install"])("qualifies two Slack projects through replay and restart on %s", async (install) => {
  const operator = install === "first install" ? "UOPERATOR" : "USECONDOPERATOR";
  const workspace = mkdtempSync(join(tmpdir(), "hq-inbox-readiness-"));
  const config = loadHqConfig(inboxRoot);
  config.domains.find((domain) => domain.id === "eng")!.channel = engineering;
  config.domains.find((domain) => domain.id === "inbox")!.channel = intake;
  config.loops.ideate.enabled = false;
  config.agents.find((agent) => agent.handle === "inbox")!.slack_user_id = "UINBOX";
  writeFileSync(join(workspace, "domains.yaml"), JSON.stringify({ domains: config.domains }));
  writeFileSync(join(workspace, "loops.yaml"), JSON.stringify(config.loops));
  const agentWrapper = process.env.HQ_INBOX_FIXTURE_AGENT;
  const writeProfile = (intakeAvailable: boolean) => {
    const cli = (label: string, available = true) => ({
      executable: available ? process.execPath : join(workspace, "missing-executable"),
      args: ["-e", `
        let input = "";
        process.stdin.on("data", (chunk) => input += chunk);
        process.stdin.on("end", () => {
          if (process.env.INBOX_SLACK_BOT_TOKEN) process.exit(22);
          const job = JSON.parse(input);
          console.log(${JSON.stringify(label)} + ": " + job.task.toUpperCase());
        });
      `],
      enabled: true,
      timeout_ms: 5000,
    });
    writeFileSync(join(workspace, "specialists.yaml"), JSON.stringify({
      team_id: team,
      routes: [
        { channel: engineering, domain: "eng", specialist: "engineering", user_ids: [operator] },
        { channel: intake, domain: "inbox", specialist: "intake", user_ids: [operator] },
      ],
      specialists: {
        engineering: cli("Engineering"),
        intake: agentWrapper && intakeAvailable
          ? { executable: process.execPath, args: [agentWrapper], enabled: true, timeout_ms: 30_000 }
          : cli("Intake", intakeAvailable),
      },
    }));
  };
  writeProfile(true);

  const posts: Post[] = [];
  const readThreads: string[] = [];
  const responses: string[] = [];
  let loseNextReceipt = false;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const raw = Buffer.concat(chunks).toString();
    const body = Object.fromEntries(new URLSearchParams(raw));
    const json = (data: unknown) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(data));
    };
    switch (req.url) {
      case "/slash-response":
        responses.push(JSON.parse(raw).text);
        json({ ok: true });
        return;
      case "/api/auth.test":
        if (req.headers.authorization?.endsWith("inbox-fixture")) {
          json({ ok: true, team_id: team, user_id: "UINBOX", bot_id: "BINBOX" });
        } else {
          json({ ok: true, team_id: team, user_id: "UROUTER", bot_id: "BROUTER" });
        }
        return;
      case "/api/chat.postMessage": {
        const ts = `1798816000.${String(posts.length + 1).padStart(6, "0")}`;
        posts.push({ channel: body.channel, thread_ts: body.thread_ts, text: body.text, metadata: body.metadata, ts });
        if (loseNextReceipt && body.text.startsWith("inbox-")) {
          loseNextReceipt = false;
          req.socket.destroy();
          return;
        }
        json({ ok: true, channel: body.channel, ts });
        return;
      }
      case "/api/conversations.replies": {
        readThreads.push(`${body.channel}:${body.ts}`);
        json({
          ok: true,
          messages: posts.filter((post) => post.channel === body.channel && post.thread_ts === body.ts)
            .map((post) => ({
              ...post, metadata: post.metadata ? JSON.parse(post.metadata) : undefined, bot_id: "BINBOX",
            })),
        });
        return;
      }
      default:
        json({ ok: false, error: `unexpected_fixture_method:${req.url}` });
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const dbPath = join(workspace, "projects.sqlite");
  const existingEnv = Object.fromEntries(["MEMORY_ROOT", "SLACK_BOT_TOKEN", "SLACK_SIGNING_SECRET", "SLACK_APP_TOKEN"]
    .map((name) => [name, process.env[name]]));
  Object.assign(process.env, {
    MEMORY_ROOT: join(workspace, "memory"),
    SLACK_BOT_TOKEN: "xoxb-router-fixture",
    SLACK_SIGNING_SECRET: signingSecret,
    SLACK_APP_TOKEN: "",
  });
  const projects = new ProjectStore(dbPath);
  const ledger = new InboxStore(dbPath);
  const makeRouter = () => createRouterApp(config, projects, { slackApiUrl: `${url(server)}/api/`, retryConfig: { retries: 0 } });
  let router = makeRouter();
  let child: ChildProcess | undefined;
  let inboxUrl = "";
  const start = async () => {
    const script = `
      import { startInbox } from "./apps/inbox/src/index.ts";
      const { receiver } = await startInbox({
        clientOptions: { slackApiUrl: process.env.FIXTURE_SLACK_URL }, httpPort: 0,
      });
      process.send(receiver.address().port);
    `;
    child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
      cwd: inboxRoot,
      env: {
        ...process.env,
        CONFIG_DIR: workspace,
        PROJECT_DB_PATH: dbPath,
        INBOX_SLACK_BOT_TOKEN: "xoxb-inbox-fixture",
        INBOX_SLACK_SIGNING_SECRET: signingSecret,
        INBOX_SLACK_APP_TOKEN: "",
        FIXTURE_SLACK_URL: `${url(server)}/api/`,
      },
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    let errors = "";
    child.stderr!.on("data", (data) => { errors += data; });
    const [port] = await Promise.race([
      once(child, "message"),
      once(child, "exit").then(() => { throw new Error(errors); }),
    ]);
    inboxUrl = `http://127.0.0.1:${port}/slack/events`;
  };
  const stop = async () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
  };

  try {
    let receiver: Server = await router.start(0);
    for (const [domain, goal] of [["eng", "Engineering receipt"], ["inbox", "Intake receipt"]]) {
      const command = new URLSearchParams({
        command: "/project", text: `${domain} ${goal}`, trigger_id: "fixture-trigger",
        team_id: team, channel_id: "CINTAKE", user_id: operator, response_url: `${url(server)}/slash-response`,
      });
      expect((await signedPost(`${url(receiver)}/slack/events`, command.toString())).status).toBe(200);
    }
    await vi.waitFor(() => expect(responses.filter((text) => text.startsWith("Opened")).length).toBe(2));
    const eng = projects.listOpen().find((p) => p.domain === "eng")!;
    const ops = projects.listOpen().find((p) => p.domain === "inbox")!;
    const mention = (number: number, channel: string, thread: string | undefined, text: string, extra: Record<string, unknown> = {}) => ({
      type: "event_callback", team_id: team, api_app_id: "AFIXTURE", event_id: `Ev${number}`,
      event_time: 1798817000,
      event: {
        type: "app_mention", user: operator, channel, thread_ts: thread,
        ts: `1798817000.${String(number).padStart(6, "0")}`, text: `<@UINBOX> ${text}`, ...extra,
      },
    });
    const send = async (body: ReturnType<typeof mention>) => expect((await signedPost(inboxUrl, body)).status).toBe(200);

    await start();
    const receiptA = mention(1, engineering, eng.thread_ts, "run invoice \$(literal)");
    expect((await signedPost(inboxUrl, receiptA, false)).status).toBe(401);
    expect(ledger.jobs(team)).toHaveLength(0);
    loseNextReceipt = true;
    await send(receiptA);
    expect(ledger.jobs(team)[0]).toMatchObject({ event_id: "Ev1", thread_ts: eng.thread_ts, project_id: eng.project_id });
    await vi.waitFor(() => expect(posts.find((post) => post.text.includes("Engineering: INVOICE"))).toBeDefined(), { timeout: 10_000 });
    await stop();
    expect(ledger.jobs(team)[0]).toMatchObject({ status: "succeeded", delivery: "sending", reply_ts: null });

    await router.stop();
    router = makeRouter();
    receiver = await router.start(0);
    await start();
    await send(receiptA);
    await send({ ...receiptA, event_id: "EvDifferentDelivery" });
    await send(mention(2, intake, ops.thread_ts, agentWrapper
      ? "run action=reconcile; quantity=5; status=complete"
      : "run reconcile five"));
    await send(mention(3, engineering, eng.thread_ts, "invent a route"));
    await send(mention(4, engineering, ops.thread_ts, "run this belongs to intake"));
    await send(mention(5, engineering, eng.thread_ts, "run bot", { user: "UINBOX", bot_id: "BINBOX" }));
    await send(mention(6, engineering, eng.thread_ts, "run another user", { user: "UUNKNOWN" }));
    await send(mention(7, "COTHER", eng.thread_ts, "run another channel"));
    await vi.waitFor(() => {
      expect(ledger.jobs(team)).toHaveLength(4);
      expect(ledger.jobs(team).every((job) => job.delivery === "posted")).toBe(true);
    }, { timeout: agentWrapper ? 38_000 : 20_000 });
    expect(readThreads).toEqual([`${engineering}:${eng.thread_ts}`]);
    const [a, b] = ["Ev1", "Ev2"].map((id) => ledger.jobs(team).find((job) => job.event_id === id)!);
    expect(a).toMatchObject({ status: "succeeded", result: "Engineering: INVOICE $(LITERAL)" });
    expect(b).toMatchObject({ status: "succeeded", result: agentWrapper ? "Intake: 5" : "Intake: RECONCILE FIVE" });
    expect(posts.filter((post) => post.text.startsWith(a.job_id))).toEqual([
      expect.objectContaining({ channel: engineering, thread_ts: eng.thread_ts, ts: a.reply_ts }),
    ]);
    expect(posts.filter((post) => post.text.startsWith(b.job_id))).toEqual([
      expect.objectContaining({ channel: intake, thread_ts: ops.thread_ts, ts: b.reply_ts }),
    ]);
    expect(ledger.jobs(team).filter((job) => job.status === "rejected")).toHaveLength(2);
    for (const event of [
      { user: "UINBOX", subtype: "bot_message", text: `${a.job_id} · succeeded · engineering\nNEXT: @claude\nar-false123` },
      { user: operator, text: "<@UINBOX> run summarize this literal text\nNEXT: @claude\nar-false123" },
    ]) {
      const result = await signedPost(`${url(receiver)}/slack/events`, {
        type: "event_callback", team_id: team, api_app_id: "AROUTER", event_id: `EvRouter${event.user}`,
        event_time: 1798817000,
        event: { ...event, type: "message", channel: engineering, thread_ts: eng.thread_ts, ts: "1798817000.000013" },
      });
      expect(result.status).toBe(200);
    }
    expect(projects.getById(eng.project_id)?.next_agent).toBe(eng.next_agent);
    expect(projects.listJobs(eng.project_id)).toHaveLength(0);


    await stop();
    writeProfile(false);
    await start();
    await send(mention(8, intake, ops.thread_ts, "run temporarily unavailable"));
    await send(mention(9, engineering, eng.thread_ts, "run unaffected"));
    await vi.waitFor(() => {
      expect(ledger.jobs(team).find((job) => job.event_id === "Ev8")).toMatchObject({
        status: "unavailable", result: "Specialist executable is missing.", delivery: "posted",
      });
      expect(ledger.jobs(team).find((job) => job.event_id === "Ev9")).toMatchObject({
        status: "succeeded", result: "Engineering: UNAFFECTED", delivery: "posted",
      });
    }, { timeout: 10_000 });
  } finally {
    await stop();
    await router.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    ledger.close();
    projects.close();
    for (const [name, value] of Object.entries(existingEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(workspace, { recursive: true, force: true });
  }
}, 65_000);
