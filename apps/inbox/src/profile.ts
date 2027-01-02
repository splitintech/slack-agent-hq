import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { HqConfig } from "@slack-agent-hq/protocol";
import { parse } from "yaml";

export const inboxRoot = fileURLToPath(new URL("../../../", import.meta.url));
export const inboxDbPath = () => process.env.PROJECT_DB_PATH ?? join(inboxRoot, "data", "projects.sqlite");

export type Specialist = {
  executable: string;
  args: string[];
  timeout_ms: number;
  enabled: boolean;
};

export type InboxRoute = {
  channel: string;
  domain: string;
  specialist: string;
  user_ids: string[];
};

export type InboxProfile = {
  team_id: string;
  routes: InboxRoute[];
  specialists: Record<string, Specialist>;
};

const plainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const slackId = (value: unknown, prefixes: string): value is string =>
  typeof value === "string" && new RegExp(`^[${prefixes}][A-Z0-9]+$`).test(value);
const specialistId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(value);

export function loadInboxProfile(config: HqConfig, root = inboxRoot): InboxProfile | null {
  const path = join(process.env.CONFIG_DIR ?? join(root, "config"), "specialists.yaml");
  if (!existsSync(path)) return null;
  const doc: unknown = parse(readFileSync(path, "utf8"));
  if (!plainObject(doc) || !slackId(doc.team_id, "T") || !Array.isArray(doc.routes)
    || !plainObject(doc.specialists)) {
    throw new Error("specialists.yaml needs team_id, routes and specialists");
  }
  const specialists: InboxProfile["specialists"] = Object.create(null);
  for (const [id, spec] of Object.entries(doc.specialists)) {
    if (!specialistId(id) || !plainObject(spec) || typeof spec.executable !== "string"
      || !isAbsolute(spec.executable) || !Array.isArray(spec.args)
      || spec.args.some((arg) => typeof arg !== "string") || typeof spec.enabled !== "boolean"
      || typeof spec.timeout_ms !== "number" || !Number.isInteger(spec.timeout_ms)
      || spec.timeout_ms < 100 || spec.timeout_ms > 30_000) {
      throw new Error(`Invalid specialist configuration for ${id}`);
    }
    specialists[id] = {
      executable: spec.executable,
      args: spec.args,
      enabled: spec.enabled,
      timeout_ms: spec.timeout_ms,
    };
  }
  const channels = new Set<string>();
  const routes = doc.routes.map((route: unknown): InboxRoute => {
    if (!plainObject(route) || !slackId(route.channel, "CG") || typeof route.domain !== "string"
      || !config.domains.some((domain) => domain.id === route.domain && domain.channel === route.channel)
      || !specialistId(route.specialist) || !Object.hasOwn(specialists, route.specialist)
      || !Array.isArray(route.user_ids) || !route.user_ids.length
      || route.user_ids.some((id) => !slackId(id, "UW")) || channels.has(route.channel)) {
      throw new Error("Each specialist route needs a unique channel ID matching domains.yaml, a specialist and allowed Slack user IDs");
    }
    channels.add(route.channel);
    return { channel: route.channel, domain: route.domain, specialist: route.specialist, user_ids: route.user_ids };
  });
  return { team_id: doc.team_id, routes, specialists };
}
