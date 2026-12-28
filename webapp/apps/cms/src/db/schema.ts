// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Normalised to third normal form. Posts follow Ghost's lifecycle: draft,
// scheduled (published_at in the future) and published. A post row holds only
// what an author writes; the HTML rendered when it goes live is derived data
// and lives in post_renditions. Two JSON columns are deliberate: a revision's
// snapshot is an immutable historical record and a rendition's table of
// contents is a value of the rendered document; neither is queried inside.
// Authors and clusters are ids validated against @clemii/article.
import type { TocEntry } from "@clemii/article";
import { relations, sql } from "drizzle-orm";
import { bigint, boolean, check, date, doublePrecision, index, integer, jsonb, pgEnum, pgTable, primaryKey, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export const postStatus = pgEnum("post_status", ["draft", "scheduled", "published"]);
export const tokenScope = pgEnum("token_scope", ["posts:read", "posts:write", "posts:publish", "analytics:read", "links:write", "annotations:write"]);

export const posts = pgTable("posts", {
  id: uuid("id").primaryKey().defaultRandom(),
  lang: text("lang").notNull(),
  slug: text("slug").notNull(),
  status: postStatus("status").notNull().default("draft"),
  title: text("title").notNull(),
  description: text("description").notNull(),
  keyword: text("keyword").notNull(),
  type: text("type").notNull(),
  cluster: text("cluster").notNull(),
  author: text("author").notNull(),
  imageAlt: text("image_alt").notNull(),
  /** The title image, media/<slug>/<name> of one of the post's own images; empty for none. */
  image: text("image").notNull().default(""),
  markdown: text("markdown").notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("posts_lang_slug").on(table.lang, table.slug),
  index("posts_status_published_at").on(table.status, table.publishedAt),
]);

export const postSecondaryKeywords = pgTable("post_secondary_keywords", {
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  position: smallint("position").notNull(),
  keyword: text("keyword").notNull(),
}, (table) => [primaryKey({ columns: [table.postId, table.position] })]);

/**
 * Images a post's Markdown references as media/<slug>/<name>. The original is
 * stored once under originals/<sha256>; its WebP renditions are written when the
 * post goes live.
 */
export const media = pgTable("media", {
  id: uuid("id").primaryKey().defaultRandom(),
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  contentType: text("content_type").notNull(),
  sha256: text("sha256").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("media_post_name").on(table.postId, table.name)]);

/** What a scheduled or published post renders to, after passing the article contract. */
export const postRenditions = pgTable("post_renditions", {
  postId: uuid("post_id").primaryKey().references(() => posts.id, { onDelete: "cascade" }),
  heading: text("heading").notNull(),
  html: text("html").notNull(),
  toc: jsonb("toc").$type<TocEntry[]>().notNull(),
  readingMinutes: integer("reading_minutes").notNull(),
  /** The website's card image for the post (its title image's or its drawn cover's); renditions before title images lack it. */
  card: text("card"),
  /**
   * The site revision that put the post live, so the admin knows when the website serves it
   * (site_state.notified_revision reaches it). Edits keep it; renditions before it lack it.
   */
  publishedRevision: bigint("published_revision", { mode: "number" }),
  renderedAt: timestamp("rendered_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Every save and status change, so any earlier version can be restored; a run of autosaves counts as one save. */
export const postRevisions = pgTable("post_revisions", {
  id: uuid("id").primaryKey().defaultRandom(),
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  status: postStatus("status").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  actor: text("actor").notNull(),
  /** Written by the editor's autosave: later autosaves of the same run replace it (posts/service.ts). */
  autosave: boolean("autosave").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("post_revisions_post_created").on(table.postId, table.createdAt)]);

/**
 * What the website shows, as a revision number. Every change to a public page
 * (publish, live edit, unpublish, a due post) takes the next revision in its
 * post's transaction; the export carries the revision it reflects and the
 * built site serves it back. One row; updating it serialises revisions in
 * commit order. The rest of the row is the deploy loop's own state.
 */
export const siteState = pgTable("site_state", {
  id: smallint("id").primaryKey().default(1),
  revision: bigint("revision", { mode: "number" }).notNull().default(0),
  /** Highest revision whose pages search engines were told about. */
  notifiedRevision: bigint("notified_revision", { mode: "number" }).notNull().default(0),
  /** The revision the last requested deploy is meant to make live, and when it was asked for. */
  deployRevision: bigint("deploy_revision", { mode: "number" }),
  deployRequestedAt: timestamp("deploy_requested_at", { withTimezone: true }),
}, (table) => [check("site_state_single_row", sql`${table.id} = 1`)]);

/**
 * The scheduler's alerts (alerts/webhook.ts), one row per occurrence it told
 * the owner about, such as "set-failed:<id>:<approved at>": inserting the key
 * first makes each alert go out once, however many rounds or instances see the
 * same failure. A new approval or a new time is a new occurrence.
 */
export const schedulerAlerts = pgTable("scheduler_alerts", {
  key: text("key").primaryKey(),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
});

/** The public pages each site revision changed. */
export const siteChanges = pgTable("site_changes", {
  revision: bigint("revision", { mode: "number" }).notNull(),
  path: text("path").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.revision, table.path] })]);

/**
 * The website's other pages (home, tools, releases, authors) as search engines
 * were last told about them, compared with the live sitemap (site/deploy.ts).
 * Pages in site_changes are not kept here: their changes are reported by
 * revision. No rows yet means nothing was reported so far.
 */
export const reportedPages = pgTable("reported_pages", {
  path: text("path").primaryKey(),
  /** The sitemap's date for the page when it was last reported, as written there; null when it had none. */
  lastmod: text("lastmod"),
  /** Since when the live sitemap has not listed the page; it counts as removed only after a while. */
  missingSince: timestamp("missing_since", { withTimezone: true }),
});

/**
 * Admin sign-ins through GitHub. The cookie holds a random token; only its
 * SHA-256 hash is stored, as for API tokens. The GitHub user id is the
 * identity (logins can be renamed); the login is kept for revisions and the UI.
 */
export const adminSessions = pgTable("admin_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  tokenHash: text("token_hash").notNull().unique(),
  githubUserId: bigint("github_user_id", { mode: "number" }).notNull(),
  githubLogin: text("github_login").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
}, (table) => [index("admin_sessions_expires").on(table.expiresAt)]);

/** Bearer tokens for agents and scripts. Only a SHA-256 hash is stored. */
export const apiTokens = pgTable("api_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

/**
 * A sign-in of the CLI through the OAuth 2.0 Device Authorization Grant
 * (RFC 8628, auth/device.ts): the CLI polls with the device code, the owner
 * approves or denies the user code in the admin, and the first poll after an
 * approval receives a new token, once.
 */
export const deviceAuthorizations = pgTable("device_authorizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  deviceCodeHash: text("device_code_hash").notNull().unique(),
  userCode: text("user_code").notNull().unique(),
  clientName: text("client_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  lastPolledAt: timestamp("last_polled_at", { withTimezone: true }),
  decidedBy: text("decided_by"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  deniedAt: timestamp("denied_at", { withTimezone: true }),
  tokenId: uuid("token_id").references(() => apiTokens.id, { onDelete: "set null" }),
});

export const apiTokenScopes = pgTable("api_token_scopes", {
  tokenId: uuid("token_id").notNull().references(() => apiTokens.id, { onDelete: "cascade" }),
  scope: tokenScope("scope").notNull(),
}, (table) => [primaryKey({ columns: [table.tokenId, table.scope] })]);

/**
 * The owner's approval of a post for an agent to schedule or publish it. It
 * names the content it covers by hash (posts/approval.ts), so any later change
 * to the text or an image leaves it lapsed; one row per post, replaced on
 * every approval.
 */
export const postApprovals = pgTable("post_approvals", {
  postId: uuid("post_id").primaryKey().references(() => posts.id, { onDelete: "cascade" }),
  contentHash: text("content_hash").notNull(),
  approvedBy: text("approved_by").notNull(),
  approvedAt: timestamp("approved_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * An agent's proposed update to a live post (PRD: proposed updates). Agents
 * never change what readers see; they propose the post's new fields here, and
 * the owner applies them in the admin. One row per post, replaced by a newer
 * proposal. `baseHash` is the live content it was made from, so it is never
 * applied over a live change; `contentHash` names the proposal as reviewed.
 */
export const postProposals = pgTable("post_proposals", {
  postId: uuid("post_id").primaryKey().references(() => posts.id, { onDelete: "cascade" }),
  fields: jsonb("fields").notNull(),
  contentHash: text("content_hash").notNull(),
  baseHash: text("base_hash").notNull(),
  /** Why the agent proposes it, shown to the owner. */
  note: text("note").notNull(),
  proposedBy: text("proposed_by").notNull(),
  proposedAt: timestamp("proposed_at", { withTimezone: true }).notNull().defaultNow(),
  /**
   * The owner's approval of an update that links to posts not live yet
   * (posts/service.ts applyProposal): it holds while `approved_hash` is the
   * proposal's `content_hash`, and the scheduler applies it once every linked
   * post is live. A proposal applied at once is gone, so it never has one.
   */
  approvedHash: text("approved_hash"),
  approvedBy: text("approved_by"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  /** The linked posts it waits for, as the CMS last checked (contract.ts LinkWait). */
  waits: jsonb("waits").$type<StoredWait[]>(),
  /** Why applying the approved update was last refused, as a go-live plan keeps it; refused_at is when the refusals began. */
  refusalCode: text("refusal_code"),
  refusalMessage: text("refusal_message"),
  refusalProblems: jsonb("refusal_problems").$type<string[]>(),
  refusedAt: timestamp("refused_at", { withTimezone: true }),
  /** When the scheduler gave up on it (posts/service.ts applyWaitingProposals): it is not tried again until approved again. */
  failedAt: timestamp("failed_at", { withTimezone: true }),
});

/** A linked post an approved update or set waits for: its slug, and when it goes live (null: once the owner approves it). */
export type StoredWait = { slug: string; at: string | null };

/**
 * How a draft should go live once the owner approves it, set by its agent or the
 * owner: at `publish_at`, or at once when it is null (or has passed by then). The
 * owner's approval carries it out (posts/service.ts approvePost). It is no
 * content, so it never lapses an approval. When carrying it out is refused, the
 * approval stands and the refusal stays here until the plan is set again. A
 * post leaves its plan behind once it is scheduled or published.
 */
/**
 * Former public addresses of posts (as WordPress keeps _wp_old_slug): a post
 * that changed its language or slug while published keeps the old one here,
 * and while it is published the website answers the old path with a 301 to
 * its current one (site/export.ts). An address belongs to one post: no other
 * post takes it while it is here, so an old link never leads to another article.
 */
export const postFormerAddresses = pgTable("post_former_addresses", {
  lang: text("lang").notNull(),
  slug: text("slug").notNull(),
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  movedAt: timestamp("moved_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.lang, table.slug] }), index("post_former_addresses_post").on(table.postId)]);

export const postGoLivePlans = pgTable("post_go_live_plans", {
  postId: uuid("post_id").primaryKey().references(() => posts.id, { onDelete: "cascade" }),
  publishAt: timestamp("publish_at", { withTimezone: true }),
  setBy: text("set_by").notNull(),
  setAt: timestamp("set_at", { withTimezone: true }).notNull().defaultNow(),
  /** Why the last approval could not carry it out: the CMS's error code, message and the contract's problems. */
  refusalCode: text("refusal_code"),
  refusalMessage: text("refusal_message"),
  refusalProblems: jsonb("refusal_problems").$type<string[]>(),
  refusedAt: timestamp("refused_at", { withTimezone: true }),
});

/**
 * A change set (PRD: change sets): new drafts and proposed updates of live
 * posts that belong together, reviewed and approved by the owner as one and
 * applied together in one transaction (sets/service.ts). `state` is only the
 * lifecycle; whether the approval holds, or a member's live post changed since
 * its proposal, follows from the members as they are now (sets/members.ts), as
 * a post's approval does. The approval names the whole set by its hash, which
 * covers every member and the go-live time. Withdrawing or applying keeps the
 * row and its members as a record; posts stay as they are.
 */
export const changeSetState = pgEnum("change_set_state", ["open", "applied", "withdrawn"]);

export const changeSets = pgTable("change_sets", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
  /** Why the agent proposes it, shown to the owner. */
  note: text("note").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** When the set goes live once approved; null: as soon as the owner approves it. */
  publishAt: timestamp("publish_at", { withTimezone: true }),
  state: changeSetState("state").notNull().default("open"),
  approvedHash: text("approved_hash"),
  approvedBy: text("approved_by"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  /** When a change left the approval lapsed, so the audit log records each lapse once. */
  approvalLapsedAt: timestamp("approval_lapsed_at", { withTimezone: true }),
  /** Why applying the approved set was last refused: the CMS's error code, message and the contract's problems; refused_at is when the refusals began. */
  refusalCode: text("refusal_code"),
  refusalMessage: text("refusal_message"),
  refusalProblems: jsonb("refusal_problems").$type<string[]>(),
  refusedAt: timestamp("refused_at", { withTimezone: true }),
  /** When the scheduler gave up on it (sets/service.ts applyDueSets): it is not tried again until the owner tries it or approves it again. */
  failedAt: timestamp("failed_at", { withTimezone: true }),
  /**
   * The linked posts outside the set an approved set to go live when approved
   * waits for, as the CMS last checked; null when it waits for none. The
   * scheduler applies it once they are live. Not part of the set's hash.
   */
  waits: jsonb("waits").$type<StoredWait[]>(),
  appliedAt: timestamp("applied_at", { withTimezone: true }),
  /** The site revision that put the set live. */
  appliedRevision: bigint("applied_revision", { mode: "number" }),
  withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
}, (table) => [index("change_sets_state").on(table.state, table.publishAt)]);

/**
 * The posts of a set: a draft, with its content as it is, or a live post, with
 * its proposed update. A post is in at most one open set, which the CMS keeps
 * under the post's row lock (sets/service.ts).
 */
export const changeSetMembers = pgTable("change_set_members", {
  setId: uuid("set_id").notNull().references(() => changeSets.id, { onDelete: "cascade" }),
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  addedBy: text("added_by").notNull(),
  addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.setId, table.postId] }), index("change_set_members_post").on(table.postId)]);

export const auditAction = pgEnum("audit_action", [
  "post.created", "post.edited", "post.image_uploaded", "post.scheduled", "post.published", "post.unpublished", "post.approved", "post.deleted",
  "post.update_proposed", "post.update_applied", "post.update_discarded",
  "post.go_live_planned", "post.go_live_cleared", "post.go_live_applied",
  "token.created", "token.revoked", "device.approved", "device.denied", "owner.signed_in",
  "link.created", "link.archived", "link.shortened",
  "goal.proposed", "goal.created", "goal.approved", "goal.archived", "goal.checked_in",
  "set.created", "set.member_added", "set.member_removed", "set.approved", "set.approval_lapsed", "set.applied", "set.withdrawn",
  "set.approval_refused",
  "annotation.created", "annotation.edited", "annotation.deleted",
  "post.update_approved",
]);

/**
 * Who or which token changed what, and when (PRD R13), written in the
 * transaction of the change. Append-only: a trigger refuses updates and deletes
 * (migration 0008). Posts, tokens and revisions are named by id without a
 * foreign key, so a deleted draft keeps its history; `subject` is the post's
 * title or the token's name at that moment, a historical record like a
 * revision's snapshot. The actor's name is what revisions show; the token or
 * GitHub id tells two tokens of one name, or a renamed login, apart.
 */
export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  action: auditAction("action").notNull(),
  actor: text("actor").notNull(),
  actorTokenId: uuid("actor_token_id"),
  actorGithubUserId: bigint("actor_github_user_id", { mode: "number" }),
  postId: uuid("post_id"),
  tokenId: uuid("token_id"),
  revisionId: uuid("revision_id"),
  /** The change set an entry is about, and its hash at that moment (sets/members.ts). */
  setId: uuid("set_id"),
  setHash: text("set_hash"),
  subject: text("subject").notNull(),
}, (table) => [
  index("audit_log_at").on(table.at, table.id),
  index("audit_log_post_at").on(table.postId, table.at),
]);

/**
 * Google Search Console numbers per post and day (PRD R12), as the property
 * reports them for the post's page, at any address it has had. `date` is
 * Search Console's day, in US Pacific time; Umami's days are UTC. `position`
 * is the average position weighted by impressions, so combine days by
 * weighting it by impressions, never by averaging averages. Search Console
 * aggregates by page, so the sum over posts is not the site's total.
 */
export const searchDaily = pgTable("search_daily", {
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  date: date("date", { mode: "string" }).notNull(),
  impressions: integer("impressions").notNull(),
  clicks: integer("clicks").notNull(),
  position: doublePrecision("position").notNull(),
}, (table) => [
  primaryKey({ columns: [table.postId, table.date] }),
  // The dashboard and the import read and replace whole days across all posts.
  index("search_daily_date").on(table.date),
]);

/**
 * The search queries a post was found for, per day (PRD R12), with the same
 * rules as search_daily. Google leaves out rare queries to protect searchers'
 * privacy, so a post's queries add up to less than its page numbers.
 */
export const searchQueries = pgTable("search_queries", {
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  date: date("date", { mode: "string" }).notNull(),
  query: text("query").notNull(),
  impressions: integer("impressions").notNull(),
  clicks: integer("clicks").notNull(),
  position: doublePrecision("position").notNull(),
}, (table) => [
  primaryKey({ columns: [table.postId, table.date, table.query] }),
  index("search_queries_date").on(table.date),
]);

/**
 * The whole property's Search Console numbers per day (PRD R12, the
 * dashboard), aggregated by property as Google totals a site: home, release
 * and blog pages together, and not the sum of search_daily, which Google
 * aggregates by page. Days as in search_daily (US Pacific).
 */
export const searchSiteDaily = pgTable("search_site_daily", {
  date: date("date", { mode: "string" }).primaryKey(),
  impressions: integer("impressions").notNull(),
  clicks: integer("clicks").notNull(),
  position: doublePrecision("position").notNull(),
});

/**
 * Umami's page views and downloads per post and US Pacific day (PRD R11), a
 * post's pages at every address it has had summed; downloads are counted on
 * the page they started from. Unique visitors are not kept: summed over days
 * they would count a person once a day.
 */
export const trafficDaily = pgTable("traffic_daily", {
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  date: date("date", { mode: "string" }).notNull(),
  pageviews: integer("pageviews").notNull(),
  downloads: integer("downloads").notNull(),
}, (table) => [primaryKey({ columns: [table.postId, table.date] }), index("traffic_daily_date").on(table.date)]);

/**
 * Every page's page views and downloads per day, all of them: the home page,
 * release notes and posts alike. Downloads count on the page they started
 * from, tagged or not, so they are exact per page and page type.
 */
export const trafficPageDaily = pgTable("traffic_page_daily", {
  date: date("date", { mode: "string" }).notNull(),
  path: text("path").notNull(),
  postId: uuid("post_id").references(() => posts.id, { onDelete: "set null" }),
  pageType: text("page_type").notNull(),
  pageviews: integer("pageviews").notNull(),
  downloads: integer("downloads").notNull(),
}, (table) => [primaryKey({ columns: [table.date, table.path] })]);

/** The whole site's page views and downloads per day: every page, the home and release pages too. */
export const trafficSiteDaily = pgTable("traffic_site_daily", {
  date: date("date", { mode: "string" }).primaryKey(),
  pageviews: integer("pageviews").notNull(),
  downloads: integer("downloads").notNull(),
});

/**
 * Page views and tagged downloads per page, day and source (PRD: traffic
 * sources and channels): every page of the site, not only posts. `source` is
 * the link's utm_source when it has one, else the referring domain ("" for
 * none); medium, campaign and content are the link's tags ("" without). A
 * download counts here only when its link was tagged: an untagged download's
 * source is unknown, and it stays counted per page in traffic_daily.
 */
export const trafficSourceDaily = pgTable("traffic_source_daily", {
  date: date("date", { mode: "string" }).notNull(),
  path: text("path").notNull(),
  postId: uuid("post_id").references(() => posts.id, { onDelete: "set null" }),
  pageType: text("page_type").notNull(),
  channel: text("channel").notNull(),
  source: text("source").notNull(),
  medium: text("medium").notNull(),
  campaign: text("campaign").notNull(),
  content: text("content").notNull(),
  pageviews: integer("pageviews").notNull(),
  downloads: integer("downloads").notNull(),
}, (table) => [
  primaryKey({ columns: [table.date, table.path, table.channel, table.source, table.medium, table.campaign, table.content] }),
  index("traffic_source_daily_post").on(table.postId, table.date),
]);

/**
 * Links we share, with campaign tags from a fixed list (PRD: tracked links),
 * so each Reddit post, newsletter or creator counts on its own row in the
 * traffic sources. A link is never edited: a changed link would split its
 * numbers, so it is archived and a new one made.
 */
export const trackedLinks = pgTable("tracked_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /** The destination's path on the website, e.g. /blog/dictation-not-working-on-mac. */
  path: text("path").notNull(),
  postId: uuid("post_id").references(() => posts.id, { onDelete: "set null" }),
  /** Where the link is shared, as the builder offers it (reddit, newsletter, creator, ...). */
  sharedOn: text("shared_on").notNull(),
  source: text("source").notNull(),
  medium: text("medium").notNull(),
  campaign: text("campaign").notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  createdBy: text("created_by").notNull(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  /**
   * The short link's code (PRD: short links), e.g. yt-demo for go.clemii.com/yt-demo.
   * Set once and never changed or reused: a printed or posted short link keeps
   * working, archived or not. Links made before short links have none until given one.
   */
  shortCode: text("short_code"),
}, (table) => [
  uniqueIndex("tracked_links_tags").on(table.path, table.source, table.medium, table.campaign, table.content),
  uniqueIndex("tracked_links_short_code").on(table.shortCode),
]);

/**
 * Goals (PRD: the Goals tab): a quarter's objectives and their key results.
 * An agent's objective is a draft until the owner approves it; the owner's
 * own is active at once. A measured key result names a metric and a scope
 * the CMS can compute exactly (goals/metrics.ts), so its progress always
 * comes from the imported numbers; a manual one is entered by the owner and
 * labelled so.
 */
export const goalObjectives = pgTable("goal_objectives", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** The quarter, e.g. 2026-Q4; its days are US Pacific days, as the numbers'. */
  quarter: text("quarter").notNull(),
  title: text("title").notNull(),
  status: text("status", { enum: ["draft", "active", "archived"] }).notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  approvedBy: text("approved_by"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
}, (table) => [index("goal_objectives_quarter").on(table.quarter, table.status)]);

export const goalKeyResults = pgTable("goal_key_results", {
  id: uuid("id").primaryKey().defaultRandom(),
  objectiveId: uuid("objective_id").notNull().references(() => goalObjectives.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  title: text("title").notNull(),
  kind: text("kind", { enum: ["measured", "manual"] }).notNull(),
  metric: text("metric"),
  scope: jsonb("scope").$type<Record<string, string>>().notNull().default({}),
  target: doublePrecision("target").notNull(),
  /** The metric over the period of equal length before, when the CMS has all of it; null otherwise. */
  baseline: doublePrecision("baseline"),
  manualValue: doublePrecision("manual_value"),
  manualAt: timestamp("manual_at", { withTimezone: true }),
});

/** The Umami import's state, one row. */
export const trafficState = pgTable("traffic_state", {
  id: smallint("id").primaryKey().default(1),
  attemptedAt: timestamp("attempted_at", { withTimezone: true }),
  importedAt: timestamp("imported_at", { withTimezone: true }),
  /** The first day Umami has, its website's creation: before it there are no numbers, which is not zero. */
  importedFrom: date("imported_from", { mode: "string" }),
  /** The last complete day imported. */
  importedThrough: date("imported_through", { mode: "string" }),
}, (table) => [check("traffic_state_single_row", sql`${table.id} = 1`)]);

/** The Search Console import's own state, one row: a failing import retries hourly, not every minute. */
export const searchConsoleState = pgTable("search_console_state", {
  id: smallint("id").primaryKey().default(1),
  attemptedAt: timestamp("attempted_at", { withTimezone: true }),
  importedAt: timestamp("imported_at", { withTimezone: true }),
  /** The first day the import covers: there are no numbers before it, which is not the same as zero. */
  importedFrom: date("imported_from", { mode: "string" }),
  /** The last day the import has numbers for (Search Console lags two to three days). */
  importedThrough: date("imported_through", { mode: "string" }),
  /** The first day Google was still counting at the last import: numbers from it on are preliminary. Null when all were final. */
  incompleteFrom: date("incomplete_from", { mode: "string" }),
}, (table) => [check("search_console_state_single_row", sql`${table.id} = 1`)]);

export const postRelations = relations(posts, ({ many, one }) => ({
  secondaryKeywords: many(postSecondaryKeywords),
  media: many(media),
  rendition: one(postRenditions, { fields: [posts.id], references: [postRenditions.postId] }),
  approval: one(postApprovals, { fields: [posts.id], references: [postApprovals.postId] }),
  proposal: one(postProposals, { fields: [posts.id], references: [postProposals.postId] }),
  goLivePlan: one(postGoLivePlans, { fields: [posts.id], references: [postGoLivePlans.postId] }),
  revisions: many(postRevisions),
  changeSets: many(changeSetMembers),
}));
export const changeSetRelations = relations(changeSets, ({ many }) => ({
  members: many(changeSetMembers),
}));
export const changeSetMemberRelations = relations(changeSetMembers, ({ one }) => ({
  set: one(changeSets, { fields: [changeSetMembers.setId], references: [changeSets.id] }),
  post: one(posts, { fields: [changeSetMembers.postId], references: [posts.id] }),
}));
export const postRevisionRelations = relations(postRevisions, ({ one }) => ({
  post: one(posts, { fields: [postRevisions.postId], references: [posts.id] }),
}));
export const mediaRelations = relations(media, ({ one }) => ({
  post: one(posts, { fields: [media.postId], references: [posts.id] }),
}));
export const postSecondaryKeywordRelations = relations(postSecondaryKeywords, ({ one }) => ({
  post: one(posts, { fields: [postSecondaryKeywords.postId], references: [posts.id] }),
}));

/**
 * Events marked on the Insights dashboard's time axis, such as a launch: one
 * UTC day and a short title. The owner adds, edits and deletes them in
 * Insights (its token holds annotations:write); each change is in the audit log.
 */
export const annotations = pgTable("annotations", {
  id: uuid("id").primaryKey().defaultRandom(),
  date: date("date", { mode: "string" }).notNull(),
  title: text("title").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("annotations_date").on(table.date)]);
