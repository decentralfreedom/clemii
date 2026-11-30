// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Announces a published release: the GitHub release v<version> and a post in
// the Discord #changelog channel, both from the release notes file. Safe to run
// again: it updates what it made before instead of posting twice.
//
//   bun src/announce.ts <version> [--dry-run] [--target <commit>] [--skip-github] [--skip-discord]
//
// --dry-run prints what would be sent and makes no network request.
// The commit to tag is --target, else the build's source-revision.txt
// (CLEMII_RELEASE_DIRECTORY, default macos/artifacts/release).
// Discord settings come from the environment or ~/.config/clemii/discord.env:
// DISCORD_BOT_TOKEN, DISCORD_GUILD_ID and, optionally,
// CLEMII_DISCORD_CHANGELOG_CHANNEL (else the channel named "changelog").
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { findReleaseNotes, readAllReleaseNotes, ReleaseNotesError } from "./files.ts";
import type { ReleaseNotes } from "./release-notes.ts";
import {
  discordMessage, githubReleaseBody, isPrerelease, releaseHeadline, releaseImageURL, releasePageURL, releaseTag,
} from "./render.ts";

const repositoryRoot = resolve(import.meta.dir, "../../../..");
const repository = process.env.CLEMII_GITHUB_REPOSITORY ?? "decentralfreedom/clemii";
const discordAPI = "https://discord.com/api/v10";

class AnnounceError extends Error {}

function run(command: string[], input?: string) {
  const result = Bun.spawnSync(command, { cwd: repositoryRoot, stdin: input === undefined ? "ignore" : new TextEncoder().encode(input), stdout: "pipe", stderr: "pipe" });
  return { ok: result.exitCode === 0, stdout: result.stdout.toString().trim(), stderr: result.stderr.toString().trim() };
}

function gitHub(path: string, method = "GET", body?: unknown) {
  const result = run(["gh", "api", "--method", method, path, ...(body === undefined ? [] : ["--input", "-"])],
    body === undefined ? undefined : JSON.stringify(body));
  return { ...result, json: result.ok && result.stdout ? JSON.parse(result.stdout) : undefined };
}

/** The commit the release was built from, which must be on main. */
function releaseRevision(target: string | undefined) {
  let revision = target;
  if (!revision) {
    const directory = process.env.CLEMII_RELEASE_DIRECTORY ?? join(repositoryRoot, "macos/artifacts/release");
    const report = join(resolve(repositoryRoot, "macos", directory), "reports/source-revision.txt");
    if (!existsSync(report)) throw new AnnounceError(`No build report at ${report}. Pass --target <commit> with the commit the release was built from.`);
    revision = readFileSync(report, "utf8").trim();
  }
  const commit = run(["git", "rev-parse", "--verify", `${revision}^{commit}`]);
  if (!commit.ok) throw new AnnounceError(`Unknown commit ${revision}. Fetch it first.`);
  return commit.stdout;
}

/** The previous release's tag, if it exists, so GitHub lists only this release's pull requests. */
function previousTag(release: ReleaseNotes, dryRun: boolean) {
  const previous = readAllReleaseNotes().find((candidate) => candidate.build < release.build);
  if (!previous) return undefined;
  if (dryRun) return releaseTag(previous);
  return gitHub(`repos/${repository}/git/ref/tags/${releaseTag(previous)}`).ok ? releaseTag(previous) : undefined;
}

function announceOnGitHub(release: ReleaseNotes, revision: string, dryRun: boolean) {
  const tag = releaseTag(release);
  const previous = previousTag(release, dryRun);
  const notes = githubReleaseBody(release);
  const request = { tag_name: tag, target_commitish: revision, name: releaseHeadline(release), prerelease: isPrerelease(release) };
  if (dryRun) {
    console.info(`GitHub release ${tag} in ${repository}, at ${revision}${previous ? `, developer notes since ${previous} if that tag exists` : ""}:`);
    console.info(JSON.stringify({ ...request, body: `${notes}\n<GitHub's generated notes>` }, null, 2));
    return;
  }
  run(["git", "fetch", "--quiet", "origin", "main"]);
  if (!run(["git", "merge-base", "--is-ancestor", revision, "origin/main"]).ok) {
    throw new AnnounceError(`${revision} is not on origin/main. Release only builds made from main.`);
  }
  // GitHub's own release notes (.github/release.yml), appended after the notes for people.
  const generated = gitHub(`repos/${repository}/releases/generate-notes`, "POST", {
    tag_name: tag, target_commitish: revision, ...(previous ? { previous_tag_name: previous } : {}),
  });
  if (!generated.ok) throw new AnnounceError(`GitHub could not generate the release notes: ${generated.stderr}`);
  const body = `${notes}\n${generated.json.body}`;
  const existing = gitHub(`repos/${repository}/releases/tags/${tag}`);
  const result = existing.ok
    ? gitHub(`repos/${repository}/releases/${existing.json.id}`, "PATCH", { name: request.name, body, prerelease: request.prerelease })
    : gitHub(`repos/${repository}/releases`, "POST", { ...request, body });
  if (!result.ok) throw new AnnounceError(`GitHub release ${tag} failed: ${result.stderr}`);
  console.info(`${existing.ok ? "Updated" : "Created"} ${result.json.html_url}`);
}

function discordSettings() {
  const file = join(homedir(), ".config/clemii/discord.env");
  const values: Record<string, string> = {};
  if (existsSync(file)) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const match = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (match) values[match[1]!] = match[2]!.replace(/^(['"])(.*)\1$/, "$2");
    }
  }
  const read = (name: string) => process.env[name] ?? values[name];
  const token = read("DISCORD_BOT_TOKEN"), guild = read("DISCORD_GUILD_ID");
  if (!token || !guild) throw new AnnounceError(`Set DISCORD_BOT_TOKEN and DISCORD_GUILD_ID in ${file} or the environment.`);
  return { token, guild, channel: read("CLEMII_DISCORD_CHANGELOG_CHANNEL") };
}

async function discord(token: string, path: string, method = "GET", body?: unknown): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`${discordAPI}${path}`, {
      method,
      headers: {
        authorization: `Bot ${token}`,
        "user-agent": "DiscordBot (https://clemii.com, 1.0)",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 429 && attempt < 3) {
      const { retry_after = 1 } = await response.json() as { retry_after?: number };
      await Bun.sleep(retry_after * 1000);
      continue;
    }
    // Discord's error bodies describe the request; they never echo the token.
    if (!response.ok) throw new AnnounceError(`Discord ${method} ${path} answered ${response.status}: ${await response.text()}`);
    return response.status === 204 ? undefined : response.json();
  }
}

const announcementChannel = 5;
const crossposted = 1 << 0;

async function announceOnDiscord(release: ReleaseNotes, dryRun: boolean) {
  const message = discordMessage(release);
  if (dryRun) {
    console.info("Discord #changelog message, then published to following servers:");
    console.info(JSON.stringify(message, null, 2));
    return;
  }
  const { token, guild, channel: configured } = discordSettings();
  const channels = await discord(token, `/guilds/${guild}/channels`) as { id: string; name: string; type: number }[];
  const channel = configured ? channels.find((candidate) => candidate.id === configured) : channels.find((candidate) => candidate.name === "changelog");
  if (!channel) throw new AnnounceError(configured ? `Channel ${configured} is not in the server.` : `The server has no channel named "changelog".`);
  const me = await discord(token, "/users/@me") as { id: string };
  const recent = await discord(token, `/channels/${channel.id}/messages?limit=50`) as { id: string; author: { id: string }; embeds: { title?: string }[]; flags?: number }[];
  const earlier = recent.find((candidate) => candidate.author.id === me.id && candidate.embeds[0]?.title === message.embeds[0]!.title);
  const posted = earlier
    ? await discord(token, `/channels/${channel.id}/messages/${earlier.id}`, "PATCH", message)
    : await discord(token, `/channels/${channel.id}/messages`, "POST", message);
  console.info(`${earlier ? "Updated" : "Posted"} the announcement in #${channel.name}.`);
  if (channel.type !== announcementChannel) {
    console.warn(`#${channel.name} is not an announcement channel, so following servers do not receive it.`);
  } else if (!((posted.flags ?? 0) & crossposted)) {
    await discord(token, `/channels/${channel.id}/messages/${posted.id}/crosspost`, "POST");
    console.info("Published it to following servers.");
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "dry-run": { type: "boolean", default: false },
      target: { type: "string" },
      "skip-github": { type: "boolean", default: false },
      "skip-discord": { type: "boolean", default: false },
    },
  });
  const version = positionals[0];
  if (!version || positionals.length > 1) throw new AnnounceError("Usage: announce-release.sh <version> [--dry-run] [--target <commit>] [--skip-github] [--skip-discord]");
  const dryRun = values["dry-run"];
  const release = findReleaseNotes(version);
  if (!release.published) {
    const reason = `${release.version} is not published yet: set published: true in its release notes once the download is verified, and deploy the website.`;
    if (!dryRun) throw new AnnounceError(reason);
    console.warn(`Note: ${reason}\n`);
  }
  if (!dryRun) {
    // Both announcements link to the release page and show its picture: they must be live first.
    for (const url of [releasePageURL(release), releaseImageURL(release)]) {
      const response = await fetch(url, { method: "HEAD" });
      if (!response.ok) throw new AnnounceError(`${url} answered ${response.status}. Deploy the website with the release published first.`);
    }
  }
  if (!values["skip-github"]) {
    let revision: string;
    try {
      revision = releaseRevision(values.target);
    } catch (error) {
      if (!dryRun || !(error instanceof AnnounceError)) throw error;
      console.warn(`Note: ${error.message}\n`);
      revision = "<release commit>";
    }
    announceOnGitHub(release, revision, dryRun);
  }
  if (!values["skip-discord"]) await announceOnDiscord(release, dryRun);
}

try {
  await main();
} catch (error) {
  if (!(error instanceof AnnounceError || error instanceof ReleaseNotesError)) throw error;
  console.error(error.message);
  process.exit(1);
}
