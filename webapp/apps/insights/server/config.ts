// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Insights' configuration, from the environment only. Every variable is
// listed in .env.production.example and docs/operations/coolify.md; a missing
// or malformed one stops the server at start with its name, never its value.

export type Config = {
  port: number;
  /** Where the owner opens Insights, e.g. https://insights.clemii.com; the OAuth callback and the CSRF origin. */
  publicUrl: string;
  github: { clientId: string; clientSecret: string };
  /** The GitHub user ids that may sign in (numeric, as the CMS's CMS_ADMIN_GITHUB_IDS). */
  allowedGithubIds: Set<number>;
  /** Signs the session cookie: 32 bytes or more, base64url. Rotating it signs everyone out. */
  sessionSecret: Buffer;
  cms: { url: string; tokens: { read: string; links: string; annotations: string } };
  /** The update-check counter; unset until it is live, and the dashboard says so. */
  counter: { url: string; token: string } | null;
};

export class ConfigError extends Error {}

const httpsUrl = (name: string, value: string | undefined, allowHttp: boolean) => {
  if (!value) throw new ConfigError(`${name} is required`);
  let url: URL;
  try { url = new URL(value); } catch { throw new ConfigError(`${name} must be a URL`); }
  if (url.protocol !== "https:" && !(allowHttp && url.protocol === "http:")) throw new ConfigError(`${name} must be an https:// URL`);
  return url.origin;
};

const required = (env: Record<string, string | undefined>, name: string) => {
  const value = env[name]?.trim();
  if (!value) throw new ConfigError(`${name} is required`);
  return value;
};

/** Reads the configuration; `allowHttp` lets tests reach their fake CMS and counter over plain HTTP. */
export function loadConfig(env: Record<string, string | undefined> = process.env, allowHttp = env.NODE_ENV !== "production"): Config {
  const ids = required(env, "INSIGHTS_ADMIN_GITHUB_IDS").split(",").map((id) => id.trim()).filter(Boolean);
  if (!ids.length || ids.some((id) => !/^[1-9]\d{0,15}$/.test(id))) throw new ConfigError("INSIGHTS_ADMIN_GITHUB_IDS must be numeric GitHub user ids, separated by commas");
  const secret = Buffer.from(required(env, "INSIGHTS_SESSION_SECRET"), "base64url");
  if (secret.length < 32) throw new ConfigError("INSIGHTS_SESSION_SECRET must be at least 32 random bytes, base64url (openssl rand -base64 48 | tr '+/' '-_' | tr -d '=')");
  const counterUrl = env.INSIGHTS_COUNTER_URL?.trim();
  const counterToken = env.INSIGHTS_COUNTER_TOKEN?.trim();
  if (Boolean(counterUrl) !== Boolean(counterToken)) throw new ConfigError("Set INSIGHTS_COUNTER_URL and INSIGHTS_COUNTER_TOKEN together, or neither");
  const tokens = {
    read: required(env, "INSIGHTS_CMS_READ_TOKEN"),
    links: required(env, "INSIGHTS_CMS_LINKS_TOKEN"),
    annotations: required(env, "INSIGHTS_CMS_ANNOTATIONS_TOKEN"),
  };
  if (new Set(Object.values(tokens)).size !== 3) throw new ConfigError("The three INSIGHTS_CMS_*_TOKEN values must be three different tokens, one scope each");
  return {
    port: Number(env.PORT ?? 3200),
    publicUrl: httpsUrl("INSIGHTS_PUBLIC_URL", env.INSIGHTS_PUBLIC_URL, false),
    github: { clientId: required(env, "INSIGHTS_GITHUB_CLIENT_ID"), clientSecret: required(env, "INSIGHTS_GITHUB_CLIENT_SECRET") },
    allowedGithubIds: new Set(ids.map(Number)),
    sessionSecret: secret,
    cms: { url: httpsUrl("INSIGHTS_CMS_URL", env.INSIGHTS_CMS_URL, allowHttp), tokens },
    counter: counterUrl && counterToken ? { url: httpsUrl("INSIGHTS_COUNTER_URL", counterUrl, allowHttp), token: counterToken } : null,
  };
}
