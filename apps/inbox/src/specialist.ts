import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { redactSecrets } from "@slack-agent-hq/protocol";
import type { Specialist } from "./profile.ts";
import type { InboxJob } from "./store.ts";

export const maxTaskLength = 2000;
const maxOutputBytes = 8192;

type RunResult = {
  status: "succeeded" | "unavailable" | "failed";
  result: string;
};

export async function runSpecialist(spec: Specialist, job: InboxJob): Promise<RunResult> {
  const cwd = await mkdtemp(join(tmpdir(), "hq-specialist-"));
  try {
    return await new Promise<RunResult>((resolve, reject) => {
      const child = spawn(spec.executable, spec.args, {
        cwd,
        shell: false,
        detached: process.platform !== "win32",
        env: { PATH: "/usr/bin:/bin", HOME: cwd, TMPDIR: cwd, LANG: "C" },
        stdio: ["pipe", "pipe", "ignore"],
      });
      let stopped: string | undefined;
      const stop = (reason: string) => {
        if (stopped) return;
        stopped = reason;
        if (child.pid) {
          try {
            if (process.platform === "win32") child.kill("SIGKILL");
            else process.kill(-child.pid, "SIGKILL");
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ESRCH") reject(error);
          }
        }
      };
      const timer = setTimeout(() => stop("Specialist timed out."), spec.timeout_ms);
      const stdout: Buffer[] = [];
      let size = 0;
      child.stdout.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxOutputBytes) stop("Specialist output exceeded its limit.");
        else stdout.push(chunk);
      });
      child.stdin.on("error", () => {});
      child.once("error", (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        resolve({
          status: "unavailable",
          result: error.code === "ENOENT" ? "Specialist executable is missing." : "Specialist could not start.",
        });
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        if (stopped || code !== 0) {
          resolve({ status: "failed", result: stopped ?? "Specialist exited unsuccessfully." });
          return;
        }
        const output = redactSecrets(Buffer.concat(stdout).toString("utf8").trim()).slice(0, 2200);
        resolve(output
          ? { status: "succeeded", result: output }
          : { status: "failed", result: "Specialist returned no result." });
      });
      child.stdin.end(JSON.stringify({
        job_id: job.job_id,
        project_id: job.project_id,
        domain: job.domain,
        task: job.task,
      }) + "\n");
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
