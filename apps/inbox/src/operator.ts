import { loadHqConfig } from "@slack-agent-hq/protocol";
import { loadDotEnv } from "../../../scripts/load-env.ts";
import { inboxDbPath, inboxRoot, loadInboxProfile } from "./profile.ts";
import { InboxStore } from "./store.ts";

function main() {
  loadDotEnv(inboxRoot);
  const profile = loadInboxProfile(loadHqConfig(inboxRoot));
  if (!profile) throw new Error("No specialists.yaml is configured.");
  const [command = "list", jobId, confirmation, ...extra] = process.argv.slice(2);
  if (extra.length || !(command === "list" && !confirmation
      || command === "retry-reply" && jobId && confirmation === "--confirmed-absent")) {
    throw new Error("Usage: npm run inbox:jobs -- list [job-id] | retry-reply <job-id> --confirmed-absent");
  }
  const inbox = new InboxStore(inboxDbPath());
  try {
    if (command === "retry-reply" && !inbox.requeueReply(profile.team_id, jobId)) {
      throw new Error("No eligible reply. Confirm the job, stop the worker and wait for the reply check lease to expire.");
    }
    console.log(JSON.stringify(inbox.jobs(profile.team_id, jobId), null, 2));
  } finally {
    inbox.close();
  }
}
try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
