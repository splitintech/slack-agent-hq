import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { InboxRoute } from "./profile.ts";

export type InboxStatus = "queued" | "running" | "succeeded" | "unavailable" | "failed" | "interrupted" | "rejected";

export type InboxRequest = {
  job_id: string;
  event_id: string;
  team_id: string;
  channel: string;
  message_ts: string;
  thread_ts: string;
  user_id: string;
  project_id: string | null;
  domain: string;
  specialist: string;
  task: string;
  status: "queued" | "rejected";
  result: string | null;
};

export type InboxJob = Omit<InboxRequest, "status"> & {
  status: InboxStatus;
  delivery: "pending" | "sending" | "posted";
  reply_ts: string | null;
  next_attempt_at: number;
};

export class InboxStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA busy_timeout = 1000;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS inbox_jobs (
        job_id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL,
        team_id TEXT NOT NULL,
        channel TEXT NOT NULL,
        message_ts TEXT NOT NULL,
        thread_ts TEXT NOT NULL,
        user_id TEXT NOT NULL,
        project_id TEXT,
        domain TEXT NOT NULL,
        specialist TEXT NOT NULL,
        task TEXT NOT NULL,
        status TEXT NOT NULL,
        result TEXT,
        delivery TEXT NOT NULL DEFAULT 'pending',
        reply_ts TEXT,
        next_attempt_at INTEGER NOT NULL,
        UNIQUE(team_id, event_id),
        UNIQUE(team_id, channel, message_ts)
      );
      CREATE INDEX IF NOT EXISTS idx_inbox_work ON inbox_jobs(team_id, channel, next_attempt_at)
        WHERE delivery != 'posted';
    `);
  }

  submit(request: InboxRequest): void {
    const { job_id, event_id, team_id, channel, message_ts, thread_ts, user_id, project_id, domain, specialist, task, status, result } = request;
    this.db.prepare(`
      INSERT INTO inbox_jobs (
        job_id, event_id, team_id, channel, message_ts, thread_ts, user_id, project_id, domain,
        specialist, task, status, result, next_attempt_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
    `).run(job_id, event_id, team_id, channel, message_ts, thread_ts, user_id, project_id, domain, specialist, task, status, result, Date.now());
  }

  next(team: string, routes: InboxRoute[]): InboxJob | undefined {
    if (!routes.length) return undefined;
    return this.db.prepare(`
      SELECT * FROM inbox_jobs
      WHERE team_id = ? AND (${routes.map(() => "(channel = ? AND domain = ?)").join(" OR ")})
        AND next_attempt_at <= ? AND delivery != 'posted'
      ORDER BY next_attempt_at, rowid LIMIT 1
    `).get(team, ...routes.flatMap(({ channel, domain }) => [channel, domain]), Date.now()) as InboxJob | undefined;
  }

  begin(jobId: string, leaseUntil: number): boolean {
    return this.db.prepare(`
      UPDATE inbox_jobs SET status = 'running', next_attempt_at = ? WHERE job_id = ? AND status = 'queued'
    `).run(leaseUntil, jobId).changes === 1;
  }

  finish(jobId: string, status: Exclude<InboxStatus, "queued" | "running" | "rejected">, result: string): void {
    this.db.prepare(`
      UPDATE inbox_jobs SET status = ?, result = ?, task = '', next_attempt_at = ?
      WHERE job_id = ? AND status = 'running'
    `).run(status, result, Date.now(), jobId);
  }

  claimDelivery(jobId: string, waitUntil: number): boolean {
    return this.db.prepare(`
      UPDATE inbox_jobs SET delivery = 'sending', next_attempt_at = ?
      WHERE job_id = ? AND delivery = 'pending' AND status NOT IN ('queued', 'running')
    `).run(waitUntil, jobId).changes === 1;
  }

  postponeDelivery(jobId: string, currentAttempt: number, nextAttempt: number): boolean {
    return this.db.prepare(`
      UPDATE inbox_jobs SET next_attempt_at = ? WHERE job_id = ? AND delivery = 'sending' AND next_attempt_at = ?
    `).run(nextAttempt, jobId, currentAttempt).changes === 1;
  }

  delivered(jobId: string, replyTs: string): void {
    this.db.prepare(`
      UPDATE inbox_jobs SET delivery = 'posted', reply_ts = ? WHERE job_id = ? AND delivery = 'sending'
    `).run(replyTs, jobId);
  }

  requeueReply(team: string, jobId: string): boolean {
    return this.db.prepare(`
      UPDATE inbox_jobs SET delivery = 'pending', next_attempt_at = ?
      WHERE team_id = ? AND job_id = ? AND delivery = 'sending' AND next_attempt_at <= ?
    `).run(Date.now(), team, jobId, Date.now()).changes === 1;
  }

  jobs(team: string, jobId?: string): Omit<InboxJob, "task" | "user_id" | "next_attempt_at">[] {
    return this.db.prepare(`
      SELECT job_id, event_id, team_id, channel, message_ts, thread_ts, project_id, domain,
        specialist, status, result, delivery, reply_ts FROM inbox_jobs
      WHERE team_id = ? AND (? IS NULL OR job_id = ?) ORDER BY rowid DESC LIMIT 100
    `).all(team, jobId ?? null, jobId ?? null) as ReturnType<InboxStore["jobs"]>;
  }

  close(): void {
    this.db.close();
  }
}
