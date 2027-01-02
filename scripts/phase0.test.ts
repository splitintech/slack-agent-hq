import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { loadHqConfig } from "@slack-agent-hq/protocol";
import { checkPhase0Code, checkPhase0Live, formatPhase0Report } from "./phase0.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("phase0 code-side checklist", () => {
  it("passes YAML, pins, templates, and slash commands", () => {
    const checks = checkPhase0Code(root);
    const failed = checks.filter((c) => !c.ok);
    expect(failed, failed.map((c) => `${c.id}: ${c.detail}`).join("; ")).toEqual([]);
    const report = formatPhase0Report(checks, []);
    expect(report.ok).toBe(true);
  });

  it("reports the two configured specialist routes and detects missing inbox credentials", () => {
    const dir = mkdtempSync(join(tmpdir(), "hq-phase0-specialists-"));
    const config = loadHqConfig(root);
    config.domains.find((domain) => domain.id === "eng")!.channel = "CENGINEERING";
    config.domains.find((domain) => domain.id === "inbox")!.channel = "COPERATIONS";
    writeFileSync(join(dir, "domains.yaml"), JSON.stringify({ domains: config.domains }));
    copyFileSync(join(root, "config/examples/specialists.example.yaml"), join(dir, "specialists.yaml"));
    vi.stubEnv("CONFIG_DIR", dir);
    vi.stubEnv("INBOX_SLACK_BOT_TOKEN", undefined);
    vi.stubEnv("INBOX_SLACK_APP_TOKEN", undefined);
    try {
      expect(checkPhase0Code(root).find((check) => check.id === "inbox.specialists")).toMatchObject({
        ok: true,
        detail: "eng → CENGINEERING → engineering, inbox → COPERATIONS → intake",
      });
      expect(checkPhase0Live().filter((check) => check.id.startsWith("live.inbox_")))
        .toEqual([
          { id: "live.inbox_slack_bot_token", ok: false, detail: "unset" },
          { id: "live.inbox_slack_app_token", ok: false, detail: "unset" },
        ]);
      config.domains.find((domain) => domain.id === "eng")!.channel = "CWRONG";
      writeFileSync(join(dir, "domains.yaml"), JSON.stringify({ domains: config.domains }));
      expect(checkPhase0Code(root).find((check) => check.id === "inbox.specialists")?.ok).toBe(false);
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
