// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// One publishing round, once: bun run cms:publish-due. It takes the
// scheduler's own round lock (jobs/round.ts), so it never runs beside a
// scheduler round; when one is running it skips, as that round does the work.
import { connectDatabase } from "../db/client";
import { loadConfig } from "../config";
import { createObjectStore } from "../storage/object-store";
import { webhookAlert } from "../alerts/webhook";
import { jsonLog, publishingRound, roundLock } from "./round";
import { singleRunner } from "./single-runner";

const config = loadConfig();
const { db, close } = connectDatabase(config.databaseUrl);
let healthy = true;
try {
  const ran = await singleRunner(db, roundLock, async () => { healthy = await publishingRound({ db, media: createObjectStore(config.media) }, {
    alert: webhookAlert(config.alertWebhookUrl, jsonLog), adminUrl: config.admin?.publicUrl,
  }); });
  if (!ran) jsonLog("info", "Skipped: a scheduler round is running now and does this work");
} finally {
  await close();
}
if (!healthy) process.exitCode = 1;
