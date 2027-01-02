import { createHash } from "node:crypto";
import { isAnyBot, redactSecrets, type ProjectStore } from "@slack-agent-hq/protocol";
import type { ConversationsRepliesResponse, WebClient } from "@slack/web-api";
import type { InboxProfile } from "./profile.ts";
import { maxTaskLength, runSpecialist } from "./specialist.ts";
import { InboxStore, type InboxJob } from "./store.ts";

type SlackEnvelope = {
  type?: string;
  team_id?: string;
  event_id?: string;
  is_ext_shared_channel?: boolean;
  event?: {
    type?: string;
    text?: string;
    user?: string;
    channel?: string;
    ts?: string;
    thread_ts?: string;
    bot_id?: string;
    subtype?: string;
  };
};

const timestamp = (value: string | undefined): value is string => Boolean(value && /^\d+\.\d{6}$/.test(value));
const metadataType = "agent_hq_inbox_result";
const replyLeaseMs = 8000;
const reconcileDelayMs = 60_000;

type WorkerOptions = {
  profile: InboxProfile;
  inbox: InboxStore;
  projects: ProjectStore;
  slack: WebClient;
  botUser: string;
  botId: string;
  historyToken?: string;
};

export class InboxWorker {
  private interval?: ReturnType<typeof setInterval>;
  private current?: Promise<void>;

  constructor(private readonly options: WorkerOptions) {}

  accept(body: SlackEnvelope): void {
    const { profile, projects, inbox, botUser, botId } = this.options;
    const { event } = body;
    if (body.type !== "event_callback" || body.team_id !== profile.team_id || body.is_ext_shared_channel
      || !body.event_id || event?.type !== "app_mention" || !event.channel || !event.user
      || !timestamp(event.ts) || (event.thread_ts !== undefined && !timestamp(event.thread_ts))
      || isAnyBot(event) || event.subtype || event.user === botUser || event.user === botId) return;

    const route = profile.routes.find((route) => route.channel === event.channel);
    if (!route?.user_ids.includes(event.user)) return;
    const threadTs = event.thread_ts ?? event.ts;
    const project = projects.getByThread(event.channel, threadTs);
    const text = (event.text ?? "").replace(`<@${botUser}>`, "").trim();
    const task = text.match(/^run\s+([\s\S]+)$/i)?.[1]?.trim();
    const usableProject = project?.domain === route.domain && project.status !== "done";
    const result = !usableProject
      ? `No open ${route.domain} project route for this thread. Start a project with /project ${route.domain} and make the request in its thread.`
      : !task || task.length > maxTaskLength
        ? `Unknown request. Reply @inbox run <task> in this project thread (up to ${maxTaskLength} characters).`
        : null;

    const jobId = "inbox-" + createHash("sha256")
      .update(JSON.stringify([profile.team_id, event.channel, event.ts])).digest("hex").slice(0, 24);
    inbox.submit({
      job_id: jobId,
      event_id: body.event_id,
      team_id: profile.team_id,
      channel: event.channel,
      message_ts: event.ts,
      thread_ts: threadTs,
      user_id: event.user,
      project_id: usableProject ? project.project_id : null,
      domain: route.domain,
      specialist: route.specialist,
      task: result || !task ? "" : redactSecrets(task),
      status: result ? "rejected" : "queued",
      result,
    });
  }

  start(): void {
    this.interval = setInterval(() => this.wake(), 500);
    this.wake();
  }

  wake(): void {
    if (!this.interval || this.current) return;
    this.current = this.processNext().catch(() => {
      console.error("@inbox worker could not reach its job store. Check the local database.");
    }).finally(() => { this.current = undefined; });
  }

  async stop(): Promise<void> {
    clearInterval(this.interval);
    this.interval = undefined;
    await this.current;
  }

  private async processNext(): Promise<void> {
    const { inbox, profile, projects } = this.options;
    const job = inbox.next(profile.team_id, profile.routes);
    if (!job) return;
    if (job.status === "running") {
      inbox.finish(job.job_id, "interrupted", "The worker stopped during execution. Review the job before submitting it again.");
      return;
    }
    if (job.status === "queued") {
      const route = profile.routes.find((route) => route.channel === job.channel && route.domain === job.domain);
      const specialist = profile.specialists[job.specialist];
      if (!inbox.begin(job.job_id, Date.now() + (specialist?.timeout_ms ?? 0) + 5000)) return;
      const project = projects.getByThread(job.channel, job.thread_ts);
      if (!specialist?.enabled || route?.specialist !== job.specialist || !route.user_ids.includes(job.user_id)
        || project?.project_id !== job.project_id || project?.domain !== job.domain || project.status === "done") {
        inbox.finish(job.job_id, "unavailable", "Specialist or project route is unavailable.");
        return;
      }
      const { status, result } = await runSpecialist(specialist, job).catch(() => ({
        status: "failed" as const,
        result: "The worker could not complete specialist execution.",
      }));
      inbox.finish(job.job_id, status, result);
      return;
    }
    if (job.delivery === "pending") {
      await this.send(job);
    } else {
      await this.reconcile(job);
    }
  }

  private async send(job: InboxJob): Promise<void> {
    const { inbox, slack } = this.options;
    if (!inbox.claimDelivery(job.job_id, Date.now() + replyLeaseMs)) return;
    try {
      const reply = await slack.chat.postMessage({
        channel: job.channel,
        thread_ts: job.thread_ts,
        text: `${job.job_id} · ${job.status} · ${job.specialist}\n${job.result}`,
        metadata: { event_type: metadataType, event_payload: { job_id: job.job_id } },
        mrkdwn: false,
        unfurl_links: false,
        unfurl_media: false,
      });
      if (reply.channel !== job.channel || !timestamp(reply.ts)) throw new Error("Missing Slack receipt");
      inbox.delivered(job.job_id, reply.ts);
    } catch {
      console.error(`@inbox reply ${job.job_id} needs reconciliation`);
    }
  }

  private async reconcile(job: InboxJob): Promise<void> {
    const { inbox, slack, historyToken, botUser, botId } = this.options;
    if (!inbox.postponeDelivery(job.job_id, job.next_attempt_at, Date.now() + reconcileDelayMs)) return;
    try {
      let cursor: string | undefined;
      for (let page = 0; page < 10; page++) {
        const response: ConversationsRepliesResponse = await slack.conversations.replies({
          token: historyToken,
          channel: job.channel,
          ts: job.thread_ts,
          oldest: job.message_ts,
          inclusive: true,
          include_all_metadata: true,
          limit: 100,
          cursor,
        });
        const match = response.messages?.find((msg) => (msg.user === botUser || msg.bot_id === botId)
          && msg.thread_ts === job.thread_ts
          && (msg.metadata?.event_type === metadataType && msg.metadata.event_payload && "job_id" in msg.metadata.event_payload
              && msg.metadata.event_payload.job_id === job.job_id
            || msg.text?.startsWith(`${job.job_id} · `)));
        if (timestamp(match?.ts)) {
          inbox.delivered(job.job_id, match.ts);
          return;
        }
        cursor = response.response_metadata?.next_cursor || undefined;
        if (!cursor) return;
      }
    } catch {
      console.error(`@inbox could not read the Slack thread for ${job.job_id}`);
    }
  }
}
