// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// The post lifecycle. Each change runs in one transaction with its revision, so
// a post, its keywords, its rendition and its history always agree. A draft
// may be incomplete; a scheduled or published post always passed the article
// contract and has a rendition, so anything live is valid. A change to what the website shows also records the
// changed pages under the next site revision, in the same transaction.
//
// Agents (every token) change what readers see only with the owner's approval:
// they schedule or publish a post only while the owner's approval covers its
// content, and never change, restore or unpublish a live one; they propose an
// update to a live post instead, which only the owner applies, in the admin
// (PRD: proposed updates). These checks run
// on the post as it is inside the write's transaction. Every change also
// writes its audit log entry (PRD R13) in that transaction; a run of autosaves
// is one entry, as it is one revision.
//
// An agent may attach a go-live plan to its draft (publish when approved, or at
// a time); the owner's approval then carries it out in the same transaction,
// through the same checks as publishing or scheduling by hand. A refused plan
// leaves the approval standing and records why.
//
// A proposed update to a published post may link to posts that go live later
// (scheduled, or drafts with a go-live plan), as a draft's plan may: the owner
// approves it at once, and the scheduler applies it as soon as every post it
// links to is live (applyWaitingProposals), with applying's own strict checks.
// While a linked post is still going live it waits; one refused (a linked post
// taken back or deleted, the live post changed since) keeps why and is tried
// again for refusalGraceMinutes, as a post moved by unscheduling and scheduling
// it again comes back; then, or when it waited too long for a linked draft, it
// fails: not tried again until the owner approves it again or discards it. Whatever puts a
// version live locks the posts it links to in its transaction
// (requireLinksLive), so none is taken back before it commits.
//
// A post in an open change set (sets/service.ts) goes live only with its set:
// publishing, scheduling, its own plan or applying its proposal alone is
// refused (409 in_change_set). Every change to a post tells its sets
// (sets/members.ts), so a lapsed set approval is in the audit log.
import { linkedSitePaths } from "@clemii/article/markdown";
import { blogLanguages, blogPath, blogPolicyPages, blogPolicyPath, type BlogLanguage } from "@clemii/article/taxonomy";
import { and, asc, desc, eq, inArray, isNull, like, lte, or, sql } from "drizzle-orm";
import { recordAudit, recordAudits, type AuditAction } from "../audit/log";
import { isAgent, systemActor, type Actor } from "../auth/tokens";
import { sameMillisecond, type Database } from "../db/client";
import { media, postApprovals, postGoLivePlans, postProposals, postRenditions, postRevisions, postSecondaryKeywords, posts, siteChanges, siteState } from "../db/schema";
import { writeRenditions, type Cms } from "../media/service";
import { notePostChanges, noteSetChanges, openSetsOf } from "../sets/members";
import { formerSlugs, formerTargets, linkingPosts, movedPaths, recordMove, requireAddressFree, requireNoLinks } from "./addresses";
import { contentHash, requireApproval, requireDraftFor, type Approval } from "./approval";
import { checkPost, loadedWaits, sitePaths, storedWaits, type CoPublished, type LinkWait } from "./contract";
import { PostError } from "./errors";
import { draftDefaults, editableFields, postFields, savedFields, type PostFields, type PostPatch } from "./fields";
import { freeSlug, isUntitled, suggestedSlug, untitledSlug } from "./slug";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type Executor = Database | Transaction;

export type PostStatus = (typeof posts.$inferSelect)["status"];
export type Rendition = Omit<typeof postRenditions.$inferSelect, "postId">;
export type Post = typeof posts.$inferSelect & {
  secondaryKeywords: string[];
  rendition: Rendition | null;
  /** Names the post's fields and images as they are now (posts/approval.ts). */
  contentHash: string;
  approval: Approval | null;
  proposal: ProposalSummary | null;
  /** The SHA-256 of the title image's original, when the post names one it has. */
  titleImageSha256: string | null;
  /** Who saved the post's latest version: an agent's token or the owner. */
  lastEditedBy: string | null;
  goLivePlan: GoLivePlan | null;
  /** For a published post, whether the website serves it yet (as the scheduler last saw it); null otherwise. */
  onSite: boolean | null;
  /** The open change set the post is in (sets/service.ts): it goes live with the set, not on its own. */
  changeSet: { id: string; title: string } | null;
};

/** How a draft goes live once the owner approves it (db/schema.ts postGoLivePlans). */
export type GoLivePlan = {
  /** When it goes live; null: as soon as the owner approves it. */
  publishAt: Date | null;
  setBy: string; setAt: Date;
  /** Why the last approval could not carry it out. */
  refusal: { code: string; message: string; problems: string[]; at: Date } | null;
};

/** An agent's proposed update to a live post, as the post carries it; its fields come from getProposal. */
export type ProposalSummary = {
  contentHash: string; note: string; proposedBy: string; proposedAt: Date;
  /** Whether the live post is still as it was when proposed: only then can it be applied. */
  current: boolean;
  /**
   * The posts not live yet it links to, which it waits for once approved, as the CMS last
   * checked: when proposed, approved, and in every scheduler round while approved.
   */
  waits: LinkWait[];
  /** The owner approved it while it links to posts not live yet: the scheduler applies it once they are. */
  approval: ProposalApproval | null;
};

export type ProposalApproval = {
  approvedBy: string; approvedAt: Date;
  /** Why the scheduler could not apply it, since `at` (applyWaitingProposals); it tries again until it fails. */
  refusal: { code: string; message: string; problems: string[]; at: Date } | null;
  /** When the scheduler gave up on it: not tried again until the owner approves it again or discards it. */
  failedAt: Date | null;
};

export { PostError };

/** The public address of a post (its language is validated on every write). */
const pagePath = (post: Post) => blogPath(post.lang as BlogLanguage, post.slug);

const withRelations = {
  secondaryKeywords: { columns: { keyword: true as const }, orderBy: [asc(postSecondaryKeywords.position)] },
  rendition: { columns: { heading: true as const, html: true as const, toc: true as const, readingMinutes: true as const, card: true as const, publishedRevision: true as const, renderedAt: true as const } },
  media: { columns: { name: true as const, sha256: true as const } },
  approval: { columns: { contentHash: true as const, approvedBy: true as const, approvedAt: true as const } },
  proposal: { columns: { fields: false as const, postId: false as const } },
  goLivePlan: { columns: { postId: false as const } },
  revisions: { columns: { actor: true as const }, orderBy: [desc(postRevisions.createdAt), desc(postRevisions.id)], limit: 1 },
  changeSets: { columns: { setId: true as const }, with: { set: { columns: { id: true as const, title: true as const, state: true as const } } } },
};

type Loaded = typeof posts.$inferSelect & {
  secondaryKeywords: Array<{ keyword: string }>;
  rendition: Rendition | null;
  media: Array<{ name: string; sha256: string }>;
  approval: { contentHash: string; approvedBy: string; approvedAt: Date } | null;
  proposal: Omit<typeof postProposals.$inferSelect, "fields" | "postId"> | null;
  goLivePlan: Omit<typeof postGoLivePlans.$inferSelect, "postId"> | null;
  revisions: Array<{ actor: string }>;
  changeSets: Array<{ setId: string; set: { id: string; title: string; state: string } }>;
};

/** The site revision the website serves, as the scheduler last saw it (site/deploy.ts). */
async function siteLiveRevision(db: Executor) {
  const [state] = await db.select({ live: siteState.notifiedRevision }).from(siteState);
  return state?.live ?? 0;
}

const planOf = (plan: Loaded["goLivePlan"]): GoLivePlan | null => plan && {
  publishAt: plan.publishAt, setBy: plan.setBy, setAt: plan.setAt,
  refusal: plan.refusedAt ? { code: plan.refusalCode ?? "refused", message: plan.refusalMessage ?? "", problems: plan.refusalProblems ?? [], at: plan.refusedAt } : null,
};

const compose = (liveRevision: number) => ({ secondaryKeywords, media, approval, proposal, goLivePlan, revisions, changeSets, ...row }: Loaded): Post => {
  const post = { ...row, secondaryKeywords: secondaryKeywords.map((keyword) => keyword.keyword) };
  const hash = contentHash(editableFields(post), media);
  const titleImage = post.image ? media.find((item) => `media/${post.slug}/${item.name}` === post.image) : undefined;
  const openSet = changeSets.find((member) => member.set.state === "open")?.set;
  return {
    ...post, contentHash: hash, titleImageSha256: titleImage?.sha256 ?? null, lastEditedBy: revisions[0]?.actor ?? null,
    changeSet: openSet ? { id: openSet.id, title: openSet.title } : null,
    goLivePlan: planOf(goLivePlan),
    // A rendition from before the revision was recorded went live long ago.
    onSite: post.status !== "published" ? null : (post.rendition?.publishedRevision ?? 0) <= liveRevision,
    approval: approval && { approvedBy: approval.approvedBy, approvedAt: approval.approvedAt, current: approval.contentHash === hash },
    proposal: proposal && {
      contentHash: proposal.contentHash, note: proposal.note, proposedBy: proposal.proposedBy, proposedAt: proposal.proposedAt,
      current: proposal.baseHash === hash,
      waits: loadedWaits(proposal.waits),
      approval: proposal.approvedHash === proposal.contentHash && proposal.approvedBy && proposal.approvedAt ? {
        approvedBy: proposal.approvedBy, approvedAt: proposal.approvedAt,
        refusal: proposal.refusedAt ? { code: proposal.refusalCode ?? "refused", message: proposal.refusalMessage ?? "", problems: proposal.refusalProblems ?? [], at: proposal.refusedAt } : null,
        failedAt: proposal.failedAt,
      } : null,
    },
  };
};

async function load(db: Executor, id: string) {
  const post: Loaded | undefined = await db.query.posts.findFirst({ where: eq(posts.id, id), with: withRelations });
  if (!post) throw new PostError(404, "not_found", "No post with this id.");
  return compose(await siteLiveRevision(db))(post);
}

export { editableFields };

/** How long one run of autosaves stays a single revision. */
const autosaveRunMs = 10 * 60_000;

function uniqueSlug(error: unknown) {
  const code = (error as { cause?: { code?: string } }).cause?.code ?? (error as { code?: string }).code;
  return code === "23505" ? new PostError(409, "slug_taken", "Another post in this language already uses this slug.") : error;
}

/** Takes the next site revision for changed articles and the blog index listing them. */
async function recordSiteChange(tx: Transaction, articlePaths: string[]) {
  const paths = new Set(articlePaths.flatMap((path) => [path, path.slice(0, path.lastIndexOf("/"))]));
  const [state] = await tx.update(siteState).set({ revision: sql`${siteState.revision} + 1` }).returning({ revision: siteState.revision });
  await tx.insert(siteChanges).values([...paths].map((path) => ({ revision: state!.revision, path })));
  return state!.revision;
}

/**
 * Writes a post's state in one transaction: its row, its keywords, its
 * rendition (set, removed or left alone) and a revision.
 */
async function write(db: Database | Transaction, actor: Actor, change: {
  /** What the audit log records this change as. */
  action: AuditAction;
  id?: string;
  fields?: PostFields;
  row?: Partial<typeof posts.$inferInsert>;
  rendition?: Omit<Rendition, "renderedAt" | "publishedRevision"> | null;
  /** Public pages this change alters. */
  sitePaths?: string[];
  /** The editor saving while its author writes: one revision per run, not one per save. */
  autosave?: boolean;
  /** Names the post after this slug, numbered when its language already has it (posts/slug.ts). */
  slugFrom?: string;
  /** Adjusts the fields to the slug they got. */
  named?: (fields: PostFields) => PostFields;
  /** Refuses the change by throwing, given the post as it is now, locked until the transaction ends. */
  check?: (current: Post) => void;
  /** More writes and checks in the same transaction, after `check`, with the post as it was before this change. */
  alsoInTransaction?: (tx: Transaction, current: Post) => Promise<void>;
  /** More writes after the post's, such as the audit entries that follow its own. */
  afterwards?: (tx: Transaction) => Promise<void>;
  /** The version goes live now: lock the posts it links to and refuse unless each is published (requireLinksLive). */
  linksLive?: boolean;
}) {
  try {
    return await db.transaction(async (tx) => {
      if (change.id && (change.check || change.alsoInTransaction)) {
        await tx.select({ id: posts.id }).from(posts).where(eq(posts.id, change.id)).for("update");
        const current = await load(tx, change.id);
        change.check?.(current);
        await change.alsoInTransaction?.(tx, current);
      }
      let fields = change.fields;
      if (fields && change.slugFrom) {
        // One writer at a time picks from the slugs of a language and base, so two posts
        // created or named at once never pick the same number. Held until this transaction ends.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`post-slug\n${fields.lang}\n${change.slugFrom}`}))`);
        const taken = await tx.select({ slug: posts.slug }).from(posts)
          .where(and(eq(posts.lang, fields.lang), or(eq(posts.slug, change.slugFrom), like(posts.slug, `${change.slugFrom}-%`))));
        const base = change.slugFrom;
        const former = await formerSlugs(tx, fields.lang, (slug) => slug === base || slug.startsWith(`${base}-`));
        fields = { ...fields, slug: freeSlug(base, new Set([...taken.map((row) => row.slug), ...former])) };
      }
      if (fields && change.named) fields = change.named(fields);
      // A former address of another post stays its own (posts/addresses.ts).
      if (fields) await requireAddressFree(tx, change.id, fields.lang, fields.slug);
      const { secondaryKeywords, ...columns } = fields ?? { secondaryKeywords: undefined };
      const values = { ...columns, ...change.row };
      const [row] = change.id
        ? await tx.update(posts).set(values).where(eq(posts.id, change.id)).returning({ id: posts.id })
        : await tx.insert(posts).values(values as typeof posts.$inferInsert).returning({ id: posts.id });
      const id = row!.id;
      if (secondaryKeywords) {
        await tx.delete(postSecondaryKeywords).where(eq(postSecondaryKeywords.postId, id));
        if (secondaryKeywords.length) {
          await tx.insert(postSecondaryKeywords).values(secondaryKeywords.map((keyword, position) => ({ postId: id, position, keyword })));
        }
      }
      if (change.linksLive) await requireLinksLive(tx, [id]);
      if (change.rendition === null) await tx.delete(postRenditions).where(eq(postRenditions.postId, id));
      else if (change.rendition) {
        const rendition = { ...change.rendition, renderedAt: new Date() };
        await tx.insert(postRenditions).values({ postId: id, ...rendition })
          .onConflictDoUpdate({ target: postRenditions.postId, set: rendition });
      }
      if (change.sitePaths?.length) {
        const revision = await recordSiteChange(tx, change.sitePaths);
        // The revision that puts the post live: the website serves it once it reaches this one.
        if (change.row?.status === "published") await tx.update(postRenditions).set({ publishedRevision: revision }).where(eq(postRenditions.postId, id));
      }
      // A plan says how a draft goes live; once it is scheduled or published, it is done.
      if (change.row?.status && change.row.status !== "draft") await tx.delete(postGoLivePlans).where(eq(postGoLivePlans.postId, id));
      // Before an autosave returns: any change to a member lapses its set's approval (sets/members.ts).
      await notePostChanges(tx, [id], actor);
      const post = await load(tx, id);
      const snapshot = editableFields(post);
      if (change.autosave) {
        const [latest] = await tx.select().from(postRevisions).where(eq(postRevisions.postId, id))
          .orderBy(desc(postRevisions.createdAt), desc(postRevisions.id)).limit(1);
        if (latest?.autosave && latest.actor === actor.name && latest.status === post.status
          && Date.now() - latest.createdAt.getTime() < autosaveRunMs) {
          await tx.update(postRevisions).set({ snapshot }).where(eq(postRevisions.id, latest.id));
          return { ...post, lastEditedBy: actor.name };
        }
      }
      const [revision] = await tx.insert(postRevisions)
        .values({ postId: id, status: post.status, snapshot, actor: actor.name, autosave: Boolean(change.autosave) })
        .returning({ id: postRevisions.id });
      await recordAudit(tx, actor, change.action, { postId: id, subject: subjectOf(post), revisionId: revision!.id });
      await change.afterwards?.(tx);
      // Loaded before this version was written: it is the actor's.
      return { ...post, lastEditedBy: actor.name };
    });
  } catch (error) {
    throw uniqueSlug(error);
  }
}

/** How the audit log names a post: its title, or its slug while it has none. */
const subjectOf = (post: { title: string; slug: string }) => post.title.trim() || post.slug;

/** The blog posts a post links to, by language and slug; links to the site's other pages are left out. */
function linkedPosts(post: { lang: string; markdown: string }) {
  const lang = post.lang as BlogLanguage;
  const base = `${blogPath(lang)}/`;
  const policies = new Set(blogPolicyPages.map((page) => blogPolicyPath(page, lang)));
  return linkedSitePaths(post.markdown).filter((link) => link.startsWith(base) && !policies.has(link) && !link.slice(base.length).includes("/"))
    .map((link) => ({ link, lang, slug: link.slice(base.length) }));
}

const lockNotAvailable = (error: unknown) => ((error as { cause?: { code?: string } }).cause?.code ?? (error as { code?: string }).code) === "55P03";

/**
 * In the transaction that puts versions of these posts live (as they are written
 * in it): locks every post they link to FOR SHARE, so none is unpublished or
 * renamed until this commits, and refuses (422 contract_failed) unless each is
 * published. The render before the transaction checked the same on a snapshot;
 * this closes the gap, as publishDuePosts does for due posts. A linked post
 * being written right now refuses at once with 409 changed (NOWAIT), never a
 * deadlock between two posts going live that link to each other.
 */
async function requireLinksLive(tx: Transaction, ids: string[]) {
  const going = await tx.select({ id: posts.id, lang: posts.lang, markdown: posts.markdown }).from(posts).where(inArray(posts.id, ids));
  const links = going.flatMap(linkedPosts);
  if (!links.length) return;
  // A link to a former address reaches its post (posts/addresses.ts).
  const former = new Map((await formerTargets(tx, links)).map((row) => [`${row.lang}\n${row.slug}`, row.postId]));
  let targets: Array<{ id: string; lang: string; slug: string; status: PostStatus }>;
  try {
    targets = await tx.select({ id: posts.id, lang: posts.lang, slug: posts.slug, status: posts.status }).from(posts)
      .where(or(...links.map((link) => and(eq(posts.lang, link.lang), eq(posts.slug, link.slug))), ...(former.size ? [inArray(posts.id, [...former.values()])] : [])))
      .orderBy(asc(posts.id)).for("share", { noWait: true });
  } catch (error) {
    if (lockNotAvailable(error)) throw new PostError(409, "changed", "A post it links to is changing right now; try again.");
    throw error;
  }
  const byAddress = new Map(targets.map((target) => [`${target.lang}\n${target.slug}`, target.status]));
  const byId = new Map(targets.map((target) => [target.id, target.status]));
  const problems = [...new Set(links.flatMap(({ link, lang, slug }) => {
    const key = `${lang}\n${slug}`;
    const found = byAddress.get(key) ?? (former.has(key) ? byId.get(former.get(key)!) : undefined);
    if (found === "published") return [];
    return [found ? `internal link ${link} points to ${slug}, which is not live` : `internal link ${link} does not resolve to a published page`];
  }))];
  if (problems.length) throw new PostError(422, "contract_failed", "A post it links to is not live; nothing went live.", problems);
}

/** Refuses a change prepared from `seen` (a rendition, a status) when the post's status changed since. */
const sameStatus = (seen: Post) => (current: Post) => {
  if (current.status !== seen.status) throw new PostError(409, "changed", "The post changed meanwhile; load it again and retry.");
};

/** Refuses a change prepared from `seen` when its status or content changed since: its rendition would be stale. */
const sameContent = (seen: Post) => (current: Post) => {
  sameStatus(seen)(current);
  if (current.contentHash !== seen.contentHash) throw new PostError(409, "changed", "The post changed meanwhile; load it again and retry.");
};

/**
 * A post in an open change set goes live with the set, as the owner approves it
 * there (sets/service.ts), never on its own: neither published, scheduled, nor
 * by its own plan or proposal.
 */
const outsideSet = (post: Pick<Post, "changeSet">) => {
  if (post.changeSet) {
    throw new PostError(409, "in_change_set", `This post goes live with the change set "${post.changeSet.title}": review and approve it there, or remove it from the set first.`);
  }
};

/** When a live post's version goes live: a scheduled post at its time, a published one now. */
const liveAtOf = (post: Post) => (post.status === "scheduled" ? post.publishedAt! : "now" as const);

/**
 * Validates and renders for going live at `liveAt` ("now" or a scheduled time); throws with
 * the contract's problems, among them links to posts that will not be live by then.
 */
async function render(cms: Cms, id: string, fields: PostFields, publishedAt: Date, updatedAt: Date, liveAt: Date | "now", coPublished: CoPublished = []) {
  return (await renderFor(cms, id, fields, publishedAt, updatedAt, { liveAt, coPublished })).rendition;
}

/** As render, also for a go-live plan (contract.ts linkedPlans), whose linked posts it may wait for. */
async function renderFor(cms: Cms, id: string, fields: PostFields, publishedAt: Date, updatedAt: Date, options: { liveAt: Date | "now"; coPublished?: CoPublished; linkedPlans?: boolean }) {
  const { post, problems, waits } = await checkPost(cms, id, fields, publishedAt, updatedAt, options);
  if (problems.length) throw new PostError(422, "contract_failed", "The post does not meet the article contract.", problems);
  await writeRenditions(cms, post.images);
  return { rendition: { heading: post.heading, html: post.html, toc: post.toc, readingMinutes: post.readingMinutes, card: post.cover.cardPath }, waits };
}

/**
 * Renders a post as it would go live, with unsaved changes, without writing
 * anything but its image renditions (content-addressed, so harmless). It
 * renders also when the contract refuses something, as Ghost previews any
 * draft; links to posts not live yet are listed as pending, not as problems.
 */
export async function previewPost(cms: Cms, id: string, patch: PostPatch) {
  const post = await load(cms.db, id);
  const fields = postFields.parse({ ...editableFields(post), ...patch });
  const now = new Date();
  const { post: rendered, problems, pending } = await checkPost(cms, id, fields, post.publishedAt ?? now, now);
  await writeRenditions(cms, rendered.images);
  return {
    problems,
    pending,
    rendition: {
      heading: rendered.heading, html: rendered.html, toc: rendered.toc, readingMinutes: rendered.readingMinutes, titleImage: rendered.titleImage ?? null,
    },
  };
}

export async function listPosts(db: Executor, filter: { lang?: string; status?: PostStatus }) {
  const rows: Loaded[] = await db.query.posts.findMany({
    where: and(filter.lang ? eq(posts.lang, filter.lang) : undefined, filter.status ? eq(posts.status, filter.status) : undefined),
    with: withRelations,
    orderBy: [desc(posts.updatedAt)],
  });
  return rows.map(compose(await siteLiveRevision(db)));
}

export const getPost = load;

/** The posts with these ids, in no particular order. */
export async function loadPosts(db: Executor, ids: string[]) {
  if (!ids.length) return [];
  const rows: Loaded[] = await db.query.posts.findMany({ where: inArray(posts.id, ids), with: withRelations });
  return rows.map(compose(await siteLiveRevision(db)));
}

/** A post's images are referenced as media/<slug>/<name>, so they follow a changed slug. */
const moveImages = (fields: PostFields, from: string): PostFields => (fields.slug === from ? fields
  : { ...fields, markdown: fields.markdown.replaceAll(`](media/${from}/`, `](media/${fields.slug}/`) });

/** Starts a draft from whatever is given; without a slug it takes one from its heading. */
export function createDraft(db: Database, input: PostPatch, actor: Actor) {
  const fields = postFields.parse({ ...draftDefaults, ...input, slug: input.slug ?? untitledSlug });
  return write(db, actor, { action: "post.created", fields, slugFrom: input.slug ? undefined : suggestedSlug(fields) });
}

/**
 * @param options.force the owner confirmed moving a published post that live or
 * scheduled posts link to (409 linked_from otherwise, naming them; posts/addresses.ts)
 */
export async function updatePost(cms: Cms, id: string, patch: PostPatch, actor: Actor, options: { autosave?: boolean; force?: boolean } = {}) {
  const post = await load(cms.db, id);
  requireDraftFor(actor, post);
  const merged = postFields.parse({ ...editableFields(post), ...patch });
  // A draft that started without a heading takes its slug from the one it gets.
  const unnamed = post.status === "draft" && patch.slug === undefined && isUntitled(post.slug) && suggestedSlug(merged) !== untitledSlug;
  const fields = moveImages(merged, post.slug);
  const updatedAt = new Date();
  // A live post changes only to another valid version.
  const rendition = post.status === "draft" ? undefined : await render(cms, id, fields, post.publishedAt!, updatedAt, liveAtOf(post));
  // A live post's page changes, at its old and its new address.
  const sitePaths = post.status === "published" ? [pagePath(post), blogPath(fields.lang, fields.slug)] : undefined;
  // A published post that changes its address keeps the old one, which redirects to the new (posts/addresses.ts).
  const moves = post.status === "published" && (fields.lang !== post.lang || fields.slug !== post.slug);
  return write(cms.db, actor, {
    action: "post.edited", id, fields, row: { updatedAt }, rendition, sitePaths,
    check: (current) => { sameStatus(post)(current); requireDraftFor(actor, current); },
    ...(moves ? {
      alsoInTransaction: async (tx: Transaction, current: Post) => {
        if (current.lang !== post.lang || current.slug !== post.slug) throw new PostError(409, "changed", "The post changed meanwhile; load it again and retry.");
        await requireNoLinks(tx, current, "move", Boolean(options.force));
        await recordMove(tx, id, current, fields);
      },
    } : {}),
    // Only a draft is autosaved; every change to a live post is a revision of its own.
    autosave: options.autosave && post.status === "draft",
    ...(unnamed ? { slugFrom: suggestedSlug(merged), named: (named: PostFields) => moveImages(named, post.slug) } : {}),
  });
}

/**
 * Removes a draft with its revisions and images; its audit log entries stay. A
 * live post is unpublished first, so nothing public disappears unannounced.
 */
export async function deletePost(db: Database, id: string, actor: Actor) {
  await db.transaction(async (tx) => {
    await tx.select({ id: posts.id }).from(posts).where(eq(posts.id, id)).for("update");
    const post = await load(tx, id);
    if (post.status !== "draft") throw new PostError(409, "not_a_draft", "Unpublish the post before deleting it.");
    // Its address must not vanish from under posts that still link to it: unpublished, they show the link as plain text; deleted, the site build would refuse them.
    const linking = await linkingPosts(tx, post);
    if (linking.length) {
      throw new PostError(409, "linked_from", "Posts link to this post; remove those links before deleting it.", linking.map((item) => `${item.lang}/${item.slug} (${item.status}): ${item.title.trim() || item.slug}`));
    }
    const sets = await openSetsOf(tx, [id]);
    // Rows of the post go with it (cascade), its place in a change set too. Stored originals are named by their content and may be shared, so they stay.
    await tx.delete(posts).where(and(eq(posts.id, id), eq(posts.status, "draft")));
    await recordAudit(tx, actor, "post.deleted", { postId: id, subject: subjectOf(post) });
    await noteSetChanges(tx, sets, actor);
  });
}

export async function schedulePost(cms: Cms, id: string, at: Date, actor: Actor) {
  if (at.getTime() <= Date.now()) throw new PostError(422, "not_in_future", "Schedule a time in the future, or publish now.");
  const post = await load(cms.db, id);
  if (post.status === "published") throw new PostError(409, "already_published", "Unpublish the post before scheduling it.");
  requireApproval(actor, post);
  outsideSet(post);
  const rendition = await render(cms, id, editableFields(post), at, at, at);
  return write(cms.db, actor, {
    action: "post.scheduled", id, row: { status: "scheduled", publishedAt: at }, rendition,
    check: (current) => { sameContent(post)(current); requireApproval(actor, current); outsideSet(current); },
  });
}

/**
 * @param dates an imported article's original publication and update dates;
 * otherwise a post published before keeps its date and a new one goes live now.
 * @param coPublished posts going live in the same import, which it may link to
 */
export async function publishPost(cms: Cms, id: string, actor: Actor, dates?: { publishedAt: Date; updatedAt: Date }, coPublished: CoPublished = []) {
  const post = await load(cms.db, id);
  if (post.status === "published") return post;
  requireApproval(actor, post);
  outsideSet(post);
  const publishedAt = dates?.publishedAt
    ?? (post.publishedAt && post.publishedAt.getTime() <= Date.now() ? post.publishedAt : new Date());
  const updatedAt = dates?.updatedAt ?? post.updatedAt;
  const rendition = await render(cms, id, editableFields(post), publishedAt, updatedAt, "now", coPublished);
  return write(cms.db, actor, {
    action: "post.published", id, row: { status: "published", publishedAt, updatedAt }, rendition, sitePaths: [pagePath(post)],
    check: (current) => { sameContent(post)(current); requireApproval(actor, current); outsideSet(current); },
    // An import's articles link to each other and go live one by one: its own check counts them as live.
    linksLive: !coPublished.length,
  });
}

/**
 * @param options.force the owner confirmed taking off the site a published post
 * that live or scheduled posts link to (409 linked_from otherwise, naming them):
 * their links to it then show as plain text (posts/addresses.ts)
 */
export async function unpublishPost(db: Database, id: string, actor: Actor, options: { force?: boolean } = {}) {
  const post = await load(db, id);
  if (post.status === "draft") return post;
  if (isAgent(actor)) throw new PostError(403, "owner_only", "Only the owner unpublishes a post, in the admin.");
  const keepDate = post.publishedAt && post.publishedAt.getTime() <= Date.now();
  const sitePaths = post.status === "published" ? [pagePath(post)] : undefined;
  return write(db, actor, {
    action: "post.unpublished", id, row: { status: "draft", publishedAt: keepDate ? post.publishedAt : null }, rendition: null, sitePaths,
    // A proposal updates a live post; a draft is changed directly.
    alsoInTransaction: async (tx, current) => {
      if (current.status === "published") await requireNoLinks(tx, current, "unpublish", Boolean(options.force));
      await tx.delete(postProposals).where(eq(postProposals.postId, id));
    },
  });
}

/** What carrying out a plan writes: the post published now, or scheduled at a time. */
type GoLive = { action: "post.published" | "post.scheduled"; row: Partial<typeof posts.$inferInsert>; rendition: Omit<Rendition, "renderedAt" | "publishedRevision">; sitePaths?: string[]; linksLive?: boolean };

const sameMoment = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);

/** The latest time a linked post goes live, and at least `now`. */
const latest = (now: Date, waits: LinkWait[]) => new Date(Math.max(now.getTime(), ...waits.map((wait) => wait.at?.getTime() ?? 0)));

/**
 * Prepares carrying out a plan as publishPost and schedulePost would, with their
 * checks, except that linked drafts with plans count as going live (contract.ts):
 * at a time that has not passed, the post is scheduled for it; otherwise it goes
 * live now or, when posts it links to go live later, as soon as they do (scheduled,
 * and held by the scheduler while a linked draft waits for its approval).
 */
async function prepareGoLive(cms: Cms, post: Post, plan: GoLivePlan): Promise<GoLive> {
  if (post.status !== "draft") throw new PostError(409, "not_a_draft", "Only a draft goes live by its plan.");
  const fields = editableFields(post);
  const now = new Date();
  if (plan.publishAt && plan.publishAt > now) {
    const at = plan.publishAt;
    const { rendition } = await renderFor(cms, post.id, fields, at, at, { liveAt: at, linkedPlans: true });
    return { action: "post.scheduled", row: { status: "scheduled", publishedAt: at }, rendition };
  }
  const publishedAt = post.publishedAt && post.publishedAt <= now ? post.publishedAt : now;
  const { rendition, waits } = await renderFor(cms, post.id, fields, publishedAt, post.updatedAt, { liveAt: "now", linkedPlans: true });
  if (!waits.length) return { action: "post.published", row: { status: "published", publishedAt, updatedAt: post.updatedAt }, rendition, sitePaths: [pagePath(post)], linksLive: true };
  const at = latest(now, waits);
  const scheduled = await renderFor(cms, post.id, fields, at, at, { liveAt: at, linkedPlans: true });
  return { action: "post.scheduled", row: { status: "scheduled", publishedAt: at }, rendition: scheduled.rendition };
}

const changedSinceReview = () => new PostError(409, "changed_since_review", "The post changed after you reviewed it; review it again before approving.");
const planChangedSinceReview = () => new PostError(409, "plan_changed", "The go-live plan changed after you reviewed it; review it again before approving.");

/**
 * The owner approves a post as they reviewed it: `reviewedHash` is the
 * contentHash they saw, so a change made meanwhile is never approved unseen.
 * With `reviewedPlan`, the go-live plan they saw, the approval also carries it
 * out (published or scheduled by the owner) in the same transaction; a plan
 * changed meanwhile is refused (409 plan_changed). When going live is refused,
 * the approval still stands and the plan keeps the refusal.
 */
export async function approvePost(cms: Cms, id: string, reviewedHash: string, actor: Actor, reviewedPlan?: { publishAt: Date | null }) {
  const planChanged = (plan: GoLivePlan | null) => Boolean(reviewedPlan) && (!plan || !sameMoment(plan.publishAt, reviewedPlan!.publishAt));
  const seen = await load(cms.db, id);
  if (seen.contentHash !== reviewedHash) throw changedSinceReview();
  if (planChanged(seen.goLivePlan)) throw planChangedSinceReview();
  if (reviewedPlan) outsideSet(seen);
  // Rendered before the transaction, as publishing does; the transaction checks the post is still as seen.
  let goLive: GoLive | undefined;
  let refusal: PostError | undefined;
  if (reviewedPlan) {
    try {
      goLive = await prepareGoLive(cms, seen, seen.goLivePlan!);
    } catch (error) {
      if (!(error instanceof PostError)) throw error;
      refusal = error;
    }
  }
  return cms.db.transaction(async (tx) => {
    await tx.select({ id: posts.id }).from(posts).where(eq(posts.id, id)).for("update");
    const post = await load(tx, id);
    if (post.contentHash !== reviewedHash) throw changedSinceReview();
    if (planChanged(post.goLivePlan)) throw planChangedSinceReview();
    if (reviewedPlan) outsideSet(post);
    const approval = { contentHash: post.contentHash, approvedBy: actor.name, approvedAt: new Date() };
    await tx.insert(postApprovals).values({ postId: id, ...approval }).onConflictDoUpdate({ target: postApprovals.postId, set: approval });
    await recordAudit(tx, actor, "post.approved", { postId: id, subject: subjectOf(post) });
    if (goLive) {
      try {
        // In a savepoint: a refusal undoes going live, never the approval.
        await write(tx, actor, {
          ...goLive, id,
          check: sameContent(seen),
          afterwards: (inner) => recordAudit(inner, actor, "post.go_live_applied", { postId: id, subject: subjectOf(post) }),
        });
      } catch (error) {
        if (!(error instanceof PostError)) throw error;
        refusal = error;
      }
    }
    if (refusal) {
      await tx.update(postGoLivePlans).set({
        refusalCode: refusal.code, refusalMessage: refusal.message, refusalProblems: refusal.problems ?? [], refusedAt: new Date(),
      }).where(eq(postGoLivePlans.postId, id));
    }
    return load(tx, id);
  });
}

/**
 * Attaches how a draft should go live once the owner approves it: at
 * `publishAt`, or at once when null. Agents and the owner set it on drafts
 * only; a new plan replaces the last and its refusal. It is no content, so an
 * approval stays as it was.
 */
export async function setGoLivePlan(db: Database, id: string, publishAt: Date | null, actor: Actor) {
  if (publishAt && publishAt.getTime() <= Date.now()) throw new PostError(422, "not_in_future", "Plan a time in the future, or plan to publish when approved.");
  return db.transaction(async (tx) => {
    await tx.select({ id: posts.id }).from(posts).where(eq(posts.id, id)).for("update");
    const post = await load(tx, id);
    if (post.status !== "draft") throw new PostError(409, "not_a_draft", "Only a draft has a go-live plan; this post is already scheduled or published.");
    // A set has one go-live time for all its members.
    if (post.changeSet) throw new PostError(409, "in_change_set", `This draft goes live with the change set "${post.changeSet.title}", at the set's time; it takes no plan of its own.`);
    // The same plan again (a repeated push) changes nothing, and keeps a refusal the owner should see.
    if (post.goLivePlan && sameMoment(post.goLivePlan.publishAt, publishAt)) return post;
    const plan = { publishAt, setBy: actor.name, setAt: new Date(), refusalCode: null, refusalMessage: null, refusalProblems: null, refusedAt: null };
    await tx.insert(postGoLivePlans).values({ postId: id, ...plan }).onConflictDoUpdate({ target: postGoLivePlans.postId, set: plan });
    await recordAudit(tx, actor, "post.go_live_planned", { postId: id, subject: subjectOf(post) });
    return load(tx, id);
  });
}

/** Removes a draft's go-live plan: the owner's approval then only approves. */
export async function clearGoLivePlan(db: Database, id: string, actor: Actor) {
  return db.transaction(async (tx) => {
    await tx.select({ id: posts.id }).from(posts).where(eq(posts.id, id)).for("update");
    const post = await load(tx, id);
    if (!post.goLivePlan) return post;
    await tx.delete(postGoLivePlans).where(eq(postGoLivePlans.postId, id));
    await recordAudit(tx, actor, "post.go_live_cleared", { postId: id, subject: subjectOf(post) });
    return load(tx, id);
  });
}

const noProposal = () => new PostError(404, "no_proposal", "This post has no proposed update.");
/** A proposal without the owner's approval, or one whose approval is gone (replaced, or its post joined a set). */
export const noApproval = {
  approvedHash: null, approvedBy: null, approvedAt: null, refusalCode: null, refusalMessage: null, refusalProblems: null, refusedAt: null, failedAt: null,
};
const liveChanged = () => new PostError(409, "live_changed", "The live post changed after this update was proposed; discard it and propose it again.");

/**
 * Whether something the owner approves to go live at `liveAt` may wait for the posts it links
 * to (contract.ts linkedPlans): only what goes live now does; with a time, the strict rule holds.
 */
export const waitsFor = (liveAt: Date | "now") => liveAt === "now";

/** The later of two times a version goes live. */
const laterOf = (a: Date | "now", b: Date | "now") => (a === "now" ? b : b === "now" ? a : a > b ? a : b);

/**
 * Proposing within a change set (sets/service.ts): the update is checked with
 * the set's members counted as going live with it, at the set's time, and
 * `join` adds the post to the set in the proposal's transaction.
 */
export type ProposalInSet = { coPublished: CoPublished; liveAt: Date | "now"; join: (tx: Transaction) => Promise<void> };

/**
 * An agent proposes an update to a live post (PRD: proposed updates): the
 * post's fields as they should become, checked against the article contract
 * now, so the owner only ever reviews a valid version. Readers see nothing of
 * it until the owner applies it. The address stays (only the owner changes a
 * post's language or slug), and its images are the post's own. A newer
 * proposal replaces the last, which leaves any review or approval of the last
 * lapsed. An update to a published post may link to posts going live later
 * (contract.ts linkedPlans): it then waits for them once approved.
 */
export async function proposeUpdate(cms: Cms, id: string, patch: PostPatch, note: string, actor: Actor, inSet?: ProposalInSet) {
  const post = await load(cms.db, id);
  if (post.status === "draft") throw new PostError(409, "not_live", "This post is a draft: change it directly.");
  const fields = postFields.parse({ ...editableFields(post), ...patch });
  if (fields.lang !== post.lang || fields.slug !== post.slug) {
    throw new PostError(422, "address_change", "A proposed update keeps the post's language and slug; only the owner changes its address, in the admin.");
  }
  const images = await cms.db.select({ name: media.name, sha256: media.sha256 }).from(media).where(eq(media.postId, id));
  const hash = contentHash(fields, images);
  if (hash === post.contentHash) throw new PostError(422, "no_change", "The proposed update is the live post as it is.");
  // Images a proposal references must be the post's own: an agent cannot add images to a live post.
  // In a set, a scheduled post's update goes live no earlier than the post itself.
  const liveAt = inSet ? laterOf(liveAtOf(post), inSet.liveAt) : liveAtOf(post);
  const { problems, waits } = await checkPost(cms, id, fields, post.publishedAt ?? new Date(), new Date(), { liveAt, coPublished: inSet?.coPublished, linkedPlans: waitsFor(liveAt) });
  if (problems.length) throw new PostError(422, "contract_failed", "The proposed update does not meet the article contract.", problems);
  const text = note.trim();
  return cms.db.transaction(async (tx) => {
    await tx.select({ id: posts.id }).from(posts).where(eq(posts.id, id)).for("update");
    const current = await load(tx, id);
    if (current.status === "draft") throw new PostError(409, "not_live", "This post is a draft: change it directly.");
    const [previous] = await tx.select({ contentHash: postProposals.contentHash, baseHash: postProposals.baseHash }).from(postProposals).where(eq(postProposals.postId, id));
    // The same update again (a repeated push) keeps the owner's approval of it; any other ends it.
    const same = previous?.contentHash === hash && previous.baseHash === current.contentHash;
    const proposal = {
      fields, contentHash: hash, baseHash: current.contentHash, note: text, proposedBy: actor.name, proposedAt: new Date(), waits: storedWaits(waits),
      ...(same ? {} : noApproval),
    };
    await tx.insert(postProposals).values({ postId: id, ...proposal }).onConflictDoUpdate({ target: postProposals.postId, set: proposal });
    await recordAudit(tx, actor, "post.update_proposed", { postId: id, subject: subjectOf(current) });
    await inSet?.join(tx);
    await notePostChanges(tx, [id], actor);
    return load(tx, id);
  });
}

/** The proposed update in full: its fields, with what the post carries about it. */
export async function getProposal(db: Executor, id: string) {
  const post = await load(db, id);
  const [row] = await db.select().from(postProposals).where(eq(postProposals.postId, id));
  if (!row || !post.proposal) throw noProposal();
  return { ...post.proposal, fields: postFields.parse(row.fields) };
}

/** Withdraws a proposed update: the owner, or the agent that proposed it. */
export async function discardProposal(db: Database, id: string, actor: Actor) {
  return db.transaction(async (tx) => {
    await tx.select({ id: posts.id }).from(posts).where(eq(posts.id, id)).for("update");
    const post = await load(tx, id);
    if (!post.proposal) throw noProposal();
    if (isAgent(actor) && post.proposal.proposedBy !== actor.name) {
      throw new PostError(403, "owner_only", "Only the owner or the agent that proposed it discards a proposed update.");
    }
    await tx.delete(postProposals).where(eq(postProposals.postId, id));
    await recordAudit(tx, actor, "post.update_discarded", { postId: id, subject: subjectOf(post) });
    await notePostChanges(tx, [id], actor);
    return load(tx, id);
  });
}

/** In the transaction applying it: the proposal is still the one reviewed and was made from the live post as it is; it is used up. */
const proposalAsReviewed = (id: string, reviewedHash: string) => async (tx: Transaction, current: Post) => {
  const [row] = await tx.select().from(postProposals).where(eq(postProposals.postId, id)).for("update");
  if (!row) throw noProposal();
  if (row.contentHash !== reviewedHash) throw new PostError(409, "changed_since_review", "The proposed update changed after you reviewed it; review it again.");
  if (row.baseHash !== current.contentHash) throw liveChanged();
  await tx.delete(postProposals).where(eq(postProposals.postId, id));
};

/**
 * The owner applies a proposed update as reviewed: `reviewedHash` is the
 * proposal's contentHash they saw, so a newer proposal is never applied unseen,
 * and a live post that changed since the proposal is never overwritten by it.
 * The live post takes the proposal's fields and today's update date, which the
 * website shows next to the publication date. An update to a published post
 * that links to posts not live yet (scheduled, or drafts with a go-live plan)
 * is approved instead and waits for them: the scheduler applies it once they
 * are live (applyWaitingProposals).
 */
export async function applyProposal(cms: Cms, id: string, reviewedHash: string, actor: Actor) {
  if (isAgent(actor)) throw new PostError(403, "owner_only", "Only the owner applies a proposed update, in the admin.");
  const post = await load(cms.db, id);
  if (post.status === "draft") throw new PostError(409, "not_live", "This post is a draft now; the proposed update no longer applies.");
  outsideSet(post);
  const { fields, contentHash: proposed } = await getProposal(cms.db, id);
  if (proposed !== reviewedHash) throw new PostError(409, "changed_since_review", "The proposed update changed after you reviewed it; review it again.");
  const updatedAt = new Date();
  const liveAt = liveAtOf(post);
  const { rendition, waits } = await renderFor(cms, id, fields, post.publishedAt!, updatedAt, { liveAt, linkedPlans: waitsFor(liveAt) });
  if (!waits.length) return writeProposal(cms.db, post, fields, reviewedHash, rendition, updatedAt, actor);
  return cms.db.transaction(async (tx) => {
    await tx.select({ id: posts.id }).from(posts).where(eq(posts.id, id)).for("update");
    const current = await load(tx, id);
    sameStatus(post)(current);
    outsideSet(current);
    const [row] = await tx.select().from(postProposals).where(eq(postProposals.postId, id)).for("update");
    if (!row) throw noProposal();
    if (row.contentHash !== reviewedHash) throw new PostError(409, "changed_since_review", "The proposed update changed after you reviewed it; review it again.");
    if (row.baseHash !== current.contentHash) throw liveChanged();
    await tx.update(postProposals).set({
      ...noApproval, approvedHash: reviewedHash, approvedBy: actor.name, approvedAt: new Date(), waits: storedWaits(waits),
    }).where(eq(postProposals.postId, id));
    await recordAudit(tx, actor, "post.update_approved", { postId: id, subject: subjectOf(current) });
    return load(tx, id);
  });
}

/** Puts a proposal live, as reviewed by its hash, with a rendition checked strictly for going live now (or at the scheduled post's time). */
function writeProposal(db: Database, post: Post, fields: PostFields, reviewedHash: string, rendition: Omit<Rendition, "renderedAt" | "publishedRevision">, updatedAt: Date, actor: Actor) {
  const sitePaths = post.status === "published" ? [pagePath(post)] : undefined;
  return write(db, actor, {
    action: "post.update_applied", id: post.id, fields, row: { updatedAt }, rendition, sitePaths,
    check: (current) => { sameStatus(post)(current); outsideSet(current); },
    alsoInTransaction: proposalAsReviewed(post.id, reviewedHash),
    // A scheduled post's links are checked again when it is due (publishDuePosts).
    linksLive: post.status === "published",
  });
}

/** How long an approved update or set waits for a linked draft that goes live only once the owner approves it. */
export const undatedWaitDays = 14;

/**
 * Bounds waiting for a draft with a go-live plan but no time (it goes live only
 * once the owner approves it): an update or a set still waiting for one
 * `undatedWaitDays` after its approval fails (409 wait_expired). Waiting for a
 * scheduled post, or a draft planned for a time, has its end in sight and is
 * not bounded. Approving again starts the days afresh.
 */
export function requireWaitBound(waits: LinkWait[], approvedAt: Date, now: Date) {
  const undated = waits.filter((wait) => !wait.at).map((wait) => wait.slug);
  if (!undated.length || now.getTime() - approvedAt.getTime() < undatedWaitDays * 86_400_000) return;
  throw new PostError(409, "wait_expired", `It waited ${undatedWaitDays} days for ${undated.join(", ")}, which goes live only once the owner approves it. Approve or schedule ${undated.length > 1 ? "those posts" : "that post"}, then approve this again.`);
}

/**
 * How long the scheduler keeps trying something approved that is refused before
 * it fails. Unscheduling a post and scheduling it again is how the admin moves
 * its time, so a linked post may be a draft for a moment; a refusal that lasts
 * this long is not that. A refusal of `wait_expired` fails at once: it already waited.
 */
export const refusalGraceMinutes = 30;

/**
 * How the scheduler takes a refusal of something approved. "retry": a race with
 * a writer at this moment (the post, or a post it links to, being written),
 * tried again next round. "superseded": another run or the owner got there
 * first (applied, replaced or withdrawn meanwhile), nothing to record. "refused":
 * it cannot go live as approved now; it keeps why and is tried again until the
 * refusals have lasted refusalGraceMinutes, then it fails. Errors that are no
 * refusal (the database, the bucket) are thrown and tried again next round.
 */
export function refusalKind(code: string, superseded: ReadonlyArray<string>) {
  return code === "changed" ? "retry" as const : superseded.includes(code) ? "superseded" as const : "refused" as const;
}

/** Whether refusals that began at `refusedAt` (or `code` itself) mean it fails now. */
export const failsNow = (code: string, refusedAt: Date, now: Date) => code === "wait_expired" || now.getTime() - refusedAt.getTime() >= refusalGraceMinutes * 60_000;

/**
 * Records why an approved update is refused, keeping when the refusals began, and
 * fails it once they have lasted refusalGraceMinutes. Only for the approval
 * evaluated (its hash and time), so an owner approving again meanwhile is never
 * failed for the old one. Answers "failed" when this call failed it.
 */
async function refuseApproved(db: Database, id: string, approval: { hash: string; at: Date }, refusal: PostError, now: Date) {
  const own = and(eq(postProposals.postId, id), eq(postProposals.approvedHash, approval.hash), eq(postProposals.contentHash, approval.hash),
    sameMillisecond(postProposals.approvedAt, approval.at), isNull(postProposals.failedAt));
  const [row] = await db.update(postProposals)
    .set({ refusalCode: refusal.code, refusalMessage: refusal.message, refusalProblems: refusal.problems, refusedAt: sql`coalesce(${postProposals.refusedAt}, ${now.toISOString()}::timestamptz)` })
    .where(own).returning({ refusedAt: postProposals.refusedAt });
  if (!row) return undefined;
  if (!failsNow(refusal.code, row.refusedAt!, now)) return row.refusedAt!.getTime() === now.getTime() ? "first" as const : "again" as const;
  const failed = await db.update(postProposals).set({ failedAt: now }).where(own).returning({ id: postProposals.postId });
  return failed.length ? "failed" as const : undefined;
}

/** An approved update or set the scheduler could not apply: why, and the approval it was. */
export type Refused = { code: string; message: string; problems: string[]; approvedAt: Date };

/**
 * The scheduler's part: applies every approved update whose linked posts are
 * all live now, as `scheduler`, through applying's strict checks, on the
 * round's clock (`now`, the database's). One still waiting for posts going live
 * keeps them up to date and is tried again next round. One refused (a linked
 * post taken back to a draft without a plan or deleted, the live post changed
 * since, the contract) keeps why and is tried again; once its refusals have
 * lasted refusalGraceMinutes, or it waited too long for an undated draft
 * (requireWaitBound), it fails: it is not tried again until the owner approves
 * it again (applyProposal) or discards it. `refused` lists the refused ones
 * (`first` when this run began the refusals), `failed` only those this run
 * failed, so each is said once; `held` the races it tries again.
 */
export async function applyWaitingProposals(cms: Cms, now = new Date()) {
  const approved = await cms.db.select({ id: postProposals.postId }).from(postProposals)
    .where(and(eq(postProposals.approvedHash, postProposals.contentHash), isNull(postProposals.failedAt)));
  const scheduler = systemActor("scheduler");
  const applied: Post[] = [];
  const waiting: Array<{ id: string; lang: string; slug: string; waits: LinkWait[] }> = [];
  const refused: Array<{ id: string; lang: string; slug: string; first: boolean } & Refused> = [];
  const failed: Array<{ id: string; lang: string; slug: string } & Refused> = [];
  const held: Array<{ id: string; lang: string; slug: string; code: string; message: string; problems: string[] }> = [];
  for (const { id } of approved) {
    const post = await load(cms.db, id).catch((error: unknown) => { if (error instanceof PostError) return undefined; throw error; });
    const proposal = post?.proposal;
    if (!post || !proposal?.approval || proposal.approval.failedAt) continue;
    const approval = { hash: proposal.contentHash, at: proposal.approval.approvedAt };
    try {
      if (post.status !== "published") throw new PostError(409, "not_live", "The post is no longer published; the approved update no longer applies.");
      outsideSet(post);
      if (!proposal.current) throw liveChanged();
      const { fields } = await getProposal(cms.db, id);
      const { problems, waits } = await checkPost(cms, id, fields, post.publishedAt!, now, { liveAt: "now", linkedPlans: true, now });
      if (problems.length) throw new PostError(422, "contract_failed", "The approved update does not meet the article contract.", problems);
      if (waits.length) {
        requireWaitBound(waits, approval.at, now);
        // Waiting again (a linked post scheduled again in time) ends a refusal.
        if (proposal.approval.refusal || JSON.stringify(storedWaits(waits)) !== JSON.stringify(storedWaits(proposal.waits))) {
          await cms.db.update(postProposals).set({ waits: storedWaits(waits), refusalCode: null, refusalMessage: null, refusalProblems: null, refusedAt: null })
            .where(and(eq(postProposals.postId, id), eq(postProposals.approvedHash, approval.hash), sameMillisecond(postProposals.approvedAt, approval.at), isNull(postProposals.failedAt)));
        }
        waiting.push({ id, lang: post.lang, slug: post.slug, waits });
        continue;
      }
      const rendition = await render(cms, id, fields, post.publishedAt!, now, "now");
      applied.push(await writeProposal(cms.db, post, fields, proposal.contentHash, rendition, now, scheduler));
    } catch (error) {
      if (!(error instanceof PostError)) throw error;
      const item = { id, lang: post.lang, slug: post.slug, code: error.code, message: error.message, problems: error.problems, approvedAt: approval.at };
      const kind = refusalKind(error.code, ["no_proposal", "changed_since_review", "not_found"]);
      if (kind === "retry") held.push(item);
      if (kind !== "refused") continue;
      const outcome = await refuseApproved(cms.db, id, approval, error, now);
      if (outcome === "failed") failed.push(item);
      else if (outcome) refused.push({ ...item, first: outcome === "first" });
    }
  }
  return { applied, waiting, refused, failed, held };
}

/**
 * One post's part in going live together with others in one transaction (a
 * change set, sets/service.ts): a draft is published and a live post takes its
 * proposed update, each rendered and checked now as publishPost and
 * applyProposal do, with `coPublished` counted as live. writeTogether then
 * writes them, checking each is still as prepared, with one site revision.
 */
export type GoingLive = { post: Post; path: string | null; publishes: boolean; change: Parameters<typeof write>[2] };

export async function prepareGoingLive(cms: Cms, post: Post, coPublished: CoPublished, now = new Date()): Promise<GoingLive> {
  if (post.status === "draft") {
    const publishedAt = post.publishedAt && post.publishedAt <= now ? post.publishedAt : now;
    const rendition = await render(cms, post.id, editableFields(post), publishedAt, post.updatedAt, "now", coPublished);
    return {
      post, path: pagePath(post), publishes: true,
      change: { action: "post.published", id: post.id, row: { status: "published", publishedAt, updatedAt: post.updatedAt }, rendition, check: sameContent(post) },
    };
  }
  const { fields, contentHash: proposed, current } = await getProposal(cms.db, post.id);
  if (!current) throw liveChanged();
  const rendition = await render(cms, post.id, fields, post.publishedAt!, now, liveAtOf(post), coPublished);
  return {
    post, path: post.status === "published" ? pagePath(post) : null, publishes: false,
    change: { action: "post.update_applied", id: post.id, fields, row: { updatedAt: now }, rendition, check: sameStatus(post), alsoInTransaction: proposalAsReviewed(post.id, proposed) },
  };
}

/** Writes prepared posts in the caller's transaction, then takes one site revision for every page they change. */
export async function writeTogether(tx: Transaction, actor: Actor, going: GoingLive[]) {
  for (const item of going) await write(tx, actor, item.change);
  // Once every member is written, so members linking to each other count as live.
  await requireLinksLive(tx, going.filter((item) => item.post.status === "published" || item.publishes).map((item) => item.post.id));
  const paths = going.flatMap((item) => (item.path ? [item.path] : []));
  if (!paths.length) return null;
  const revision = await recordSiteChange(tx, paths);
  const published = going.filter((item) => item.publishes).map((item) => item.post.id);
  if (published.length) await tx.update(postRenditions).set({ publishedRevision: revision }).where(inArray(postRenditions.postId, published));
  return revision;
}

export async function listRevisions(db: Database, id: string) {
  await load(db, id);
  const rows = await db.select().from(postRevisions).where(eq(postRevisions.postId, id)).orderBy(desc(postRevisions.createdAt), desc(postRevisions.id));
  return rows.map((row) => ({ ...row, snapshot: savedFields(row.snapshot) }));
}

export async function restoreRevision(cms: Cms, id: string, revisionId: string, actor: Actor) {
  const [revision] = await cms.db.select().from(postRevisions).where(and(eq(postRevisions.id, revisionId), eq(postRevisions.postId, id)));
  if (!revision) throw new PostError(404, "not_found", "No revision with this id for this post.");
  return updatePost(cms, id, savedFields(revision.snapshot), actor);
}

/**
 * Publishes every scheduled post that is due, on the database clock (or the
 * round's `now`, read from it), so
 * concurrent or repeated runs never publish twice. A due post that links to a
 * post neither live nor going live in this run is held: it stays scheduled and
 * goes live with the first run after that post is live. Scheduling checked its
 * links, but a linked post may have been taken back or rescheduled since.
 */
export async function publishDuePosts(db: Database, now?: Date) {
  return db.transaction(async (tx) => {
    const due = await tx.select({ id: posts.id, lang: posts.lang, slug: posts.slug, author: posts.author, markdown: posts.markdown, publishedAt: posts.publishedAt }).from(posts)
      .where(and(eq(posts.status, "scheduled"), lte(posts.publishedAt, now ?? sql`now()`)))
      .for("update");
    const held: Array<{ id: string; lang: string; slug: string; links: string[]; publishedAt: Date }> = [];
    if (!due.length) return { published: [], held };
    // The posts they link to stay published until this run ends.
    const live = await tx.select({ lang: posts.lang, slug: posts.slug, author: posts.author }).from(posts)
      .where(eq(posts.status, "published")).for("share");
    const links = new Map(due.map((post) => [post.id, linkedSitePaths(post.markdown)]));
    // Former addresses of published posts lead to them (posts/addresses.ts).
    const moved = await movedPaths(tx);
    let going = due;
    for (;;) {
      const known = new Map(blogLanguages.map((lang) => [lang, new Set([...sitePaths(lang, [...live, ...going].filter((post) => post.lang === lang)), ...moved.keys()])]));
      const missing = going.map((post) => ({ ...post, links: links.get(post.id)!.filter((path) => !known.get(post.lang as BlogLanguage)!.has(path)) }))
        .filter((post) => post.links.length);
      if (!missing.length) break;
      held.push(...missing.map(({ id, lang, slug, links: broken, publishedAt }) => ({ id, lang, slug, links: broken, publishedAt: publishedAt! })));
      going = going.filter((post) => !missing.some((other) => other.id === post.id));
    }
    if (!going.length) return { published: [], held };
    const flipped = await tx.update(posts).set({ status: "published" })
      .where(and(inArray(posts.id, going.map((post) => post.id)), eq(posts.status, "scheduled")))
      .returning({ id: posts.id });
    const rows: Loaded[] = await tx.query.posts.findMany({ where: inArray(posts.id, flipped.map((row) => row.id)), with: withRelations });
    const published = rows.map(compose(await siteLiveRevision(tx)));
    const scheduler = systemActor("scheduler");
    const revisions = await tx.insert(postRevisions)
      .values(published.map((post) => ({ postId: post.id, status: post.status, snapshot: editableFields(post), actor: scheduler.name })))
      .returning({ id: postRevisions.id, postId: postRevisions.postId });
    await recordAudits(tx, scheduler, "post.published", published.map((post) => ({
      postId: post.id, subject: subjectOf(post), revisionId: revisions.find((revision) => revision.postId === post.id)?.id,
    })));
    const revision = await recordSiteChange(tx, published.map(pagePath));
    await tx.update(postRenditions).set({ publishedRevision: revision }).where(inArray(postRenditions.postId, published.map((post) => post.id)));
    return { published: published.map((post) => ({ ...post, onSite: false })), held };
  });
}
