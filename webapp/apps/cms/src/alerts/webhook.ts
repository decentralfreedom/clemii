// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The scheduler tells the owner when something approved fails for good, or a
// due post is held, by posting one short message to CMS_ALERT_WEBHOOK_URL: a
// Slack incoming webhook, or a Discord webhook through its Slack-compatible
// endpoint (the Discord URL with /slack appended), both of which take
// {"text": "..."}. Each occurrence goes out once (alertOnce, db/schema.ts
// schedulerAlerts), never per round. Sending runs after the failure is
// committed and is best effort: a failed delivery is logged, without the URL
// (a secret), and never holds up publishing. Without the variable, alerts are
// only logged; the admin and the CLI show every failure either way.
import type { Database } from "../db/client";
import { schedulerAlerts } from "../db/schema";
import type { Log } from "../jobs/round";

export type Alert = (text: string) => Promise<void>;

/** Discord takes up to 2000 characters per message (Slack more); longer alerts are cut. */
const maxText = 2000;

/** Posts alerts to the webhook, or only logs them without one. */
export function webhookAlert(url: string | undefined, log: Log, fetcher: typeof fetch = fetch): Alert {
  return async (text) => {
    log("warn", "Alert", { text, delivered: url ? "webhook" : "log only" });
    if (!url) return;
    try {
      const response = await fetcher(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: text.length > maxText ? `${text.slice(0, maxText - 3)}...` : text }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) log("error", "Sending an alert to the webhook failed", { status: response.status });
    } catch (error) {
      log("error", "Sending an alert to the webhook failed", { error: String(error).replaceAll(url, "<CMS_ALERT_WEBHOOK_URL>").slice(0, 200) });
    }
  };
}

/** True the first time `key` is seen (then the caller alerts), false after. */
export async function alertOnce(db: Database, key: string) {
  const inserted = await db.insert(schedulerAlerts).values({ key }).onConflictDoNothing().returning({ key: schedulerAlerts.key });
  return inserted.length > 0;
}
