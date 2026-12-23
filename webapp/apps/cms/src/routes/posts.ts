// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { coverPlan } from "@clemii/article";
import type { BlogLanguage } from "@clemii/article/taxonomy";
import { requireOwner, requireScope, type AuthVariables } from "../auth/tokens";
import { errorSchema, validationHook } from "./errors";
import { bodyLimit } from "hono/body-limit";
import { listMedia, maxImageBytes, uploadMedia, type Cms } from "../media/service";
import { describeWait, type LinkWait } from "../posts/contract";
import { postFields, postPatch } from "../posts/fields";
import { proposeInSet } from "../sets/service";
import {
  applyProposal, approvePost, clearGoLivePlan, createDraft, deletePost, discardProposal, getPost, getProposal, listPosts, listRevisions, previewPost, proposeUpdate, publishPost,
  restoreRevision, schedulePost, setGoLivePlan, unpublishPost, updatePost,
  type Post,
} from "../posts/service";

const statusSchema = z.enum(["draft", "scheduled", "published"]);

/** The owner confirms a change that affects posts linking to this one (409 linked_from without it). */
const forceQuery = z.object({ force: z.enum(["true", "false"]).optional().describe("true: the owner saw the posts that link to this one (409 linked_from) and confirms") });

/** A linked post not live yet that an approved update or set waits for. */
export const linkWaitSchema = z.object({
  slug: z.string(),
  at: z.iso.datetime().nullable().describe("When the linked post goes live; null: once the owner approves it (a draft with a go-live plan)"),
  message: z.string().describe("How the admin and the CLI say it, e.g. \"waits for <slug>, goes live 2026-12-23 21:00 UTC\""),
}).openapi("LinkWait");

export const serializeWaits = (waits: LinkWait[]) => waits.map((wait) => ({ slug: wait.slug, at: wait.at?.toISOString() ?? null, message: describeWait(wait) }));

const proposalApprovalSchema = z.object({
  approvedBy: z.string(), approvedAt: z.iso.datetime(),
  refusal: z.object({ code: z.string(), message: z.string(), problems: z.array(z.string()), at: z.iso.datetime().describe("When the refusals began") }).nullable()
    .describe("Why the scheduler cannot apply it now (a linked post taken back or deleted, the live post changed since, the contract). It is tried again every round, and waiting again clears this, until the refusals have lasted 30 minutes; then it fails (failedAt)."),
  failedAt: z.iso.datetime().nullable().describe("When the scheduler gave up on it: its refusal lasted 30 minutes, or (refusal code wait_expired) it still waited 14 days after the approval for a draft that goes live only once the owner approves it. Not tried again until the owner approves it again (POST /v1/posts/{id}/proposal/apply) or discards it."),
}).nullable().describe("The owner approved the update while it links to posts not live yet (waits): the scheduler applies it once they are all live. Null until then, and for an update the owner applied at once.");

const goLivePlanSchema = z.object({
  publishAt: z.iso.datetime().nullable().describe("When the post goes live; null: as soon as the owner approves it. A time that has passed by then means at once."),
  setBy: z.string().describe("Who set the plan: token:<name>[ on <device>] for an agent, github:<login> for the owner"),
  setAt: z.iso.datetime(),
  refusal: z.object({
    code: z.string().describe("The CMS's error code, such as contract_failed"),
    message: z.string(),
    problems: z.array(z.string()).describe("What the article contract refused, if anything"),
    at: z.iso.datetime(),
  }).nullable().describe("Why the owner's last approval could not carry out the plan; the approval stands. Cleared when the plan is set again."),
}).openapi("GoLivePlan");

export const postSchema = postFields.extend({
  id: z.uuid(),
  status: statusSchema,
  publishedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  rendition: z.object({
    heading: z.string(),
    html: z.string(),
    toc: z.array(z.object({ id: z.string(), text: z.string() })),
    readingMinutes: z.number().int(),
    renderedAt: z.iso.datetime(),
  }).nullable().describe("What the post renders to; present while it is scheduled or published."),
  lastEditedBy: z.string().nullable().describe("Who saved the post's latest version: token:<name>[ on <device>] for an agent, github:<login> for the owner"),
  cover: z.string().nullable().describe("The post's thumbnail: once published, its card on the website (800px WebP), as the blog shows it; before that, its title image's thumbnail from the CMS. Null without either, or when the CMS does not know the website's address (CMS_SITE_URL)."),
  thumbnail: z.string().nullable().describe("The title image as an 800px WebP from the CMS (/v1/media/{sha256}/thumbnail), whatever the post's status: what to show while the website has not built a published post's card yet. Null without a title image."),
  onSite: z.boolean().nullable().describe("For a published post, whether the website serves it yet, as the scheduler last saw (it is built a few minutes after publishing); null for drafts and scheduled posts, or when the CMS does not know the website's address."),
  goLivePlan: goLivePlanSchema.nullable().describe("How the draft goes live once the owner approves it, set by its agent or the owner; the approval carries it out. Null without one; a scheduled or published post has none."),
  contentHash: z.string().describe("Names the post's fields and images as they are now; the owner approves a post by it."),
  approval: z.object({
    approvedBy: z.string(),
    approvedAt: z.iso.datetime(),
    current: z.boolean().describe("Whether it covers the post as it is now; any change to the text or an image leaves it lapsed."),
  }).nullable().describe("The owner's approval, which agents need to schedule or publish the post."),
  proposal: z.object({
    contentHash: z.string().describe("Names the proposed version; the owner applies it by this hash."),
    note: z.string(), proposedBy: z.string(), proposedAt: z.iso.datetime(),
    current: z.boolean().describe("Whether the live post is still as it was when proposed; only then can the owner apply it."),
    waits: z.array(linkWaitSchema).describe("Posts not live yet it links to (scheduled, or drafts with a go-live plan), as last checked: once approved, it goes live after them"),
    approval: proposalApprovalSchema,
  }).nullable().describe("An agent's proposed update to this live post, waiting for the owner (GET /v1/posts/{id}/proposal has its fields)."),
  changeSet: z.object({ id: z.uuid(), title: z.string() }).nullable()
    .describe("The open change set the post is in: it goes live with the set, as the owner approves it there, and not on its own (409 in_change_set)."),
}).openapi("Post");

export const proposalSchema = z.object({
  fields: postFields,
  contentHash: z.string(), note: z.string(), proposedBy: z.string(), proposedAt: z.iso.datetime(),
  current: z.boolean().describe("Whether the live post is still as it was when proposed."),
  waits: z.array(linkWaitSchema).describe("Posts not live yet it links to, as last checked: once approved, it goes live after them"),
  approval: proposalApprovalSchema,
}).openapi("Proposal");

const serializeProposal = <T extends { proposedAt: Date; waits: LinkWait[]; approval: { approvedAt: Date; refusal: { at: Date } | null; failedAt: Date | null } | null }>(proposal: T) => ({
  ...proposal, proposedAt: proposal.proposedAt.toISOString(), waits: serializeWaits(proposal.waits),
  approval: proposal.approval && {
    ...proposal.approval, approvedAt: proposal.approval.approvedAt.toISOString(),
    refusal: proposal.approval.refusal && { ...proposal.approval.refusal, at: proposal.approval.refusal.at.toISOString() },
    failedAt: proposal.approval.failedAt?.toISOString() ?? null,
  },
});

const revisionSchema = z.object({
  id: z.uuid(), postId: z.uuid(), status: statusSchema, snapshot: postFields, actor: z.string(),
  autosave: z.boolean().describe("Written by the editor's autosave; holds the last state of that run."), createdAt: z.iso.datetime(),
}).openapi("Revision");

const thumbnailPath = (sha256: string) => `/v1/media/${sha256}/thumbnail`;

export const serializer = (siteUrl?: string) => ({ titleImageSha256, ...post }: Post) => postSchema.parse({
  ...post,
  publishedAt: post.publishedAt?.toISOString() ?? null,
  createdAt: post.createdAt.toISOString(),
  updatedAt: post.updatedAt.toISOString(),
  rendition: post.rendition && { ...post.rendition, renderedAt: post.rendition.renderedAt.toISOString() },
  // The website renders covers for the articles it shows, so a draft or scheduled post has none yet.
  // A title image's card is named after the image; a drawn cover's name follows the cover design,
  // so it is worked out now rather than read from the rendition, which keeps the design of its day.
  cover: siteUrl && post.status === "published" && post.rendition
    ? new URL(titleImageSha256 && post.rendition.card ? post.rendition.card : coverPlan(post.slug, post.lang as BlogLanguage, post.rendition.heading).cardPath, siteUrl).href
    : titleImageSha256 ? thumbnailPath(titleImageSha256) : null,
  thumbnail: titleImageSha256 ? thumbnailPath(titleImageSha256) : null,
  onSite: siteUrl ? post.onSite : null,
  goLivePlan: post.goLivePlan && {
    ...post.goLivePlan, publishAt: post.goLivePlan.publishAt?.toISOString() ?? null, setAt: post.goLivePlan.setAt.toISOString(),
    refusal: post.goLivePlan.refusal && { ...post.goLivePlan.refusal, at: post.goLivePlan.refusal.at.toISOString() },
  },
  approval: post.approval && { ...post.approval, approvedAt: post.approval.approvedAt.toISOString() },
  proposal: post.proposal && serializeProposal(post.proposal),
});

const json = <T extends z.ZodType>(schema: T, description: string) => ({ description, content: { "application/json": { schema } } });
const errors = {
  401: json(errorSchema, "Missing or invalid token"),
  403: json(errorSchema, "The token lacks the required scope, or the change needs the owner"),
  404: json(errorSchema, "No such post"),
  409: json(errorSchema, "Conflicts with the post's state or another post"),
  422: json(errorSchema, "The post does not meet the article contract"),
};
const idParam = z.object({ id: z.uuid() });
const security = [{ bearer: [] }];

export function postRoutes(cms: Cms, siteUrl?: string) {
  const serialize = serializer(siteUrl);
  const { db } = cms;
  const app = new OpenAPIHono<{ Variables: AuthVariables }>({ defaultHook: validationHook });

  app.use("/v1/posts", async (context, next) => requireScope(db, context.req.method === "GET" ? "posts:read" : "posts:write")(context, next));
  app.use("/v1/posts/:id", async (context, next) => requireScope(db, context.req.method === "GET" ? "posts:read" : "posts:write")(context, next));
  app.use("/v1/posts/:id/revisions", requireScope(db, "posts:read"));
  app.use("/v1/posts/:id/revisions/:revisionId/restore", requireScope(db, "posts:write"));
  for (const action of ["schedule", "publish", "unpublish"]) app.use(`/v1/posts/:id/${action}`, requireScope(db, "posts:publish"));
  app.use("/v1/posts/:id/preview", requireScope(db, "posts:write"));
  app.use("/v1/posts/:id/approve", requireOwner(db));
  app.use("/v1/posts/:id/go-live-plan", requireScope(db, "posts:write"));
  app.use("/v1/posts/:id/proposal", async (context, next) => requireScope(db, context.req.method === "GET" ? "posts:read" : "posts:write")(context, next));
  app.use("/v1/posts/:id/proposal/apply", requireOwner(db));

  app.openapi(createRoute({
    method: "get", path: "/v1/posts", operationId: "listPosts", tags: ["Posts"], security,
    request: { query: z.object({ lang: z.enum(["en", "de"]).optional(), status: statusSchema.optional() }) },
    responses: { 200: json(z.object({ posts: z.array(postSchema) }), "Posts, most recently changed first"), 401: errors[401], 403: errors[403] },
  }), async (context) => {
    const posts = await listPosts(db, context.req.valid("query"));
    return context.json({ posts: posts.map(serialize) }, 200);
  });

  app.openapi(createRoute({
    method: "post", path: "/v1/posts", operationId: "createDraft", tags: ["Posts"], security,
    description: "Starts a draft from any of the fields; it may be incomplete. Without a slug it takes one from its H1 (\"untitled\" until it has one). The article contract applies when the post is scheduled or published.",
    request: { body: { required: true, content: { "application/json": { schema: postPatch } } } },
    responses: { 201: json(postSchema, "The new draft"), 401: errors[401], 403: errors[403], 409: errors[409] },
  }), async (context) => context.json(serialize(await createDraft(db, context.req.valid("json"), context.var.actor)), 201));

  app.openapi(createRoute({
    method: "get", path: "/v1/posts/{id}", operationId: "getPost", tags: ["Posts"], security,
    request: { params: idParam },
    responses: { 200: json(postSchema, "The post"), 401: errors[401], 403: errors[403], 404: errors[404] },
  }), async (context) => context.json(serialize(await getPost(db, context.req.valid("param").id)), 200));

  app.openapi(createRoute({
    method: "patch", path: "/v1/posts/{id}", operationId: "updatePost", tags: ["Posts"], security,
    description: "Changes fields. A scheduled or published post is re-validated and re-rendered; an invalid change is refused. With autosave=true, the saves of one writing session (same author, up to ten minutes) share one revision. Tokens change drafts only (403 live_post). A published post that changes its language or slug keeps its old address, which the website redirects to the new one (301), and that no other post may take (409 slug_taken); while live or scheduled posts link to it, the change is refused (409 linked_from, problems name them) unless force=true.",
    request: { params: idParam, query: z.object({ autosave: z.enum(["true", "false"]).optional() }).merge(forceQuery), body: { required: true, content: { "application/json": { schema: postPatch } } } },
    responses: { 200: json(postSchema, "The updated post"), ...errors },
  }), async (context) => context.json(serialize(await updatePost(
    cms, context.req.valid("param").id, context.req.valid("json"), context.var.actor, { autosave: context.req.valid("query").autosave === "true", force: context.req.valid("query").force === "true" },
  )), 200));

  app.openapi(createRoute({
    method: "delete", path: "/v1/posts/{id}", operationId: "deletePost", tags: ["Posts"], security,
    description: "Deletes a draft with its history and images. A scheduled or published post is refused; unpublish it first. A draft that live or scheduled posts still link to (at its address or a former one) is refused (409 linked_from, problems name them): remove those links first.",
    request: { params: idParam },
    responses: { 204: { description: "The draft is gone" }, 401: errors[401], 403: errors[403], 404: errors[404], 409: errors[409] },
  }), async (context) => {
    await deletePost(db, context.req.valid("param").id, context.var.actor);
    return context.body(null, 204);
  });

  app.openapi(createRoute({
    method: "post", path: "/v1/posts/{id}/schedule", operationId: "schedulePost", tags: ["Lifecycle"], security,
    description: "Validates and renders the post now and publishes it at publishedAt. Every post it links to must be published or scheduled at or before then (422 contract_failed); the scheduler holds it while one is not. A token needs the owner's approval of the post as it is (403 approval_required or approval_lapsed).",
    request: { params: idParam, body: { required: true, content: { "application/json": { schema: z.object({ publishedAt: z.iso.datetime() }) } } } },
    responses: { 200: json(postSchema, "The scheduled post"), ...errors },
  }), async (context) => context.json(serialize(await schedulePost(
    cms, context.req.valid("param").id, new Date(context.req.valid("json").publishedAt), context.var.actor,
  )), 200));

  app.openapi(createRoute({
    method: "post", path: "/v1/posts/{id}/approve", operationId: "approvePost", tags: ["Lifecycle"], security,
    description: "The owner, signed in to the admin, approves the post as reviewed, so an agent may schedule or publish it. With goLivePlan, the post's go-live plan as reviewed, the approval also carries it out with the checks of publish and schedule: it publishes now, or schedules at the plan's time (at once when that has passed); a post linking to posts that go live later waits for them, scheduled. If going live is refused, the post is still approved and its plan names the refusal. Tokens are refused, also with posts:publish.",
    request: {
      params: idParam,
      body: { required: true, content: { "application/json": { schema: z.object({
        contentHash: z.string().describe("The post's contentHash as the owner reviewed it"),
        goLivePlan: z.object({ publishAt: z.iso.datetime().nullable() }).optional()
          .describe("The post's go-live plan as the owner reviewed it, to carry it out; omitted, the approval only approves"),
      }) } } },
    },
    responses: { 200: json(postSchema, "The approved post: published or scheduled when its plan was carried out"), 401: errors[401], 403: json(errorSchema, "Not the owner"), 404: errors[404], 409: json(errorSchema, "The post or its plan changed after the review (changed_since_review, plan_changed)") },
  }), async (context) => {
    const { contentHash, goLivePlan } = context.req.valid("json");
    const plan = goLivePlan && { publishAt: goLivePlan.publishAt ? new Date(goLivePlan.publishAt) : null };
    return context.json(serialize(await approvePost(cms, context.req.valid("param").id, contentHash, context.var.actor, plan)), 200);
  });

  app.openapi(createRoute({
    method: "put", path: "/v1/posts/{id}/go-live-plan", operationId: "setGoLivePlan", tags: ["Lifecycle"], security,
    description: "Plans how the draft goes live once the owner approves it: at publishAt, or as soon as approved when null. Agents and the owner set it on drafts only (409 not_a_draft); a time must be in the future (422 not_in_future). It replaces any plan and its refusal, and leaves the approval as it is. Nothing goes live without the owner's approval.",
    request: {
      params: idParam,
      body: { required: true, content: { "application/json": { schema: z.object({ publishAt: z.iso.datetime().nullable().describe("When to go live; null: as soon as the owner approves") }) } } },
    },
    responses: { 200: json(postSchema, "The draft with its plan"), ...errors },
  }), async (context) => {
    const { publishAt } = context.req.valid("json");
    return context.json(serialize(await setGoLivePlan(db, context.req.valid("param").id, publishAt ? new Date(publishAt) : null, context.var.actor)), 200);
  });

  app.openapi(createRoute({
    method: "delete", path: "/v1/posts/{id}/go-live-plan", operationId: "clearGoLivePlan", tags: ["Lifecycle"], security,
    description: "Removes the draft's go-live plan, so the owner's approval only approves.",
    request: { params: idParam },
    responses: { 200: json(postSchema, "The draft without a plan"), 401: errors[401], 403: errors[403], 404: errors[404] },
  }), async (context) => context.json(serialize(await clearGoLivePlan(db, context.req.valid("param").id, context.var.actor)), 200));

  app.openapi(createRoute({
    method: "post", path: "/v1/posts/{id}/publish", operationId: "publishPost", tags: ["Lifecycle"], security,
    description: "Publishes the post now. Every post it links to must be published (422 contract_failed). A token needs the owner's approval of the post as it is (403 approval_required or approval_lapsed).",
    request: { params: idParam },
    responses: { 200: json(postSchema, "The published post"), ...errors },
  }), async (context) => context.json(serialize(await publishPost(cms, context.req.valid("param").id, context.var.actor)), 200));

  app.openapi(createRoute({
    method: "post", path: "/v1/posts/{id}/unpublish", operationId: "unpublishPost", tags: ["Lifecycle"], security,
    description: "Returns the post to draft. Only the owner; tokens get 403 owner_only. A published post that live or scheduled posts link to is refused (409 linked_from, problems name them) unless force=true: their links to it then show on the website as plain text until it is back or the link is edited.",
    request: { params: idParam, query: forceQuery },
    responses: { 200: json(postSchema, "The post, back to draft"), 401: errors[401], 403: errors[403], 404: errors[404], 409: errors[409] },
  }), async (context) => context.json(serialize(await unpublishPost(db, context.req.valid("param").id, context.var.actor, { force: context.req.valid("query").force === "true" })), 200));

  const renditionSchema = z.object({
    heading: z.string(), html: z.string(), toc: z.array(z.object({ id: z.string(), text: z.string() })), readingMinutes: z.number().int(),
    titleImage: z.object({ src: z.string(), srcset: z.string(), sizes: z.string(), width: z.number().int(), height: z.number().int(), alt: z.string() })
      .nullable().describe("The title image above the article, as the website shows it; null without one"),
  });
  app.openapi(createRoute({
    method: "post", path: "/v1/posts/{id}/preview", operationId: "previewPost", tags: ["Posts"], security,
    description: "Renders the post with the given unsaved changes as it would go live, lists what the article contract refuses and the links to posts not live yet. It renders even when the contract refuses something. Saves nothing.",
    request: { params: idParam, body: { required: true, content: { "application/json": { schema: postPatch } } } },
    responses: {
      200: json(z.object({
        problems: z.array(z.string()).describe("What the article contract refuses; the post cannot go live until none are left"),
        pending: z.array(z.object({
          link: z.string().describe("The linked page, such as /blog/getting-started"),
          slug: z.string(),
          status: z.enum(["draft", "scheduled"]),
          publishedAt: z.iso.datetime().nullable().describe("When the linked post goes live, if it is scheduled"),
          message: z.string().describe("The pending link in words, as the admin and the CLI show it"),
        })).describe("Links to posts that exist but are not live yet. Not a problem: the post may be approved; it goes live only once they are live by then (scheduled at or before it, or published)."),
        rendition: renditionSchema.describe("The article as rendered, also while the contract refuses something"),
      }).openapi("Preview"), "The rendering, the contract's problems and pending links"),
      401: errors[401], 403: errors[403], 404: errors[404],
    },
  }), async (context) => {
    const { pending, ...preview } = await previewPost(cms, context.req.valid("param").id, context.req.valid("json"));
    return context.json({ ...preview, pending: pending.map((link) => ({ ...link, publishedAt: link.publishedAt?.toISOString() ?? null })) }, 200);
  });

  app.openapi(createRoute({
    method: "get", path: "/v1/posts/{id}/revisions", operationId: "listRevisions", tags: ["Revisions"], security,
    request: { params: idParam },
    responses: { 200: json(z.object({ revisions: z.array(revisionSchema) }), "Revisions, newest first"), 401: errors[401], 403: errors[403], 404: errors[404] },
  }), async (context) => {
    const revisions = await listRevisions(db, context.req.valid("param").id);
    return context.json({ revisions: revisions.map((revision) => revisionSchema.parse({ ...revision, createdAt: revision.createdAt.toISOString() })) }, 200);
  });

  app.openapi(createRoute({
    method: "post", path: "/v1/posts/{id}/revisions/{revisionId}/restore", operationId: "restoreRevision", tags: ["Revisions"], security,
    request: { params: idParam.extend({ revisionId: z.uuid() }) },
    responses: { 200: json(postSchema, "The post with the revision's content"), ...errors },
  }), async (context) => {
    const { id, revisionId } = context.req.valid("param");
    return context.json(serialize(await restoreRevision(cms, id, revisionId, context.var.actor)), 200);
  });

  const mediaSchema = z.object({
    id: z.uuid(), name: z.string(), contentType: z.string(), sha256: z.string(),
    sizeBytes: z.number().int(), width: z.number().int(), height: z.number().int(), createdAt: z.iso.datetime(),
  }).openapi("Media");
  const serializeMedia = (row: Awaited<ReturnType<typeof listMedia>>[number]) => mediaSchema.parse({ ...row, createdAt: row.createdAt.toISOString() });

  app.use("/v1/posts/:id/media", requireScope(db, "posts:read"));
  app.use("/v1/posts/:id/media/:name", requireScope(db, "posts:write"));
  app.use("/v1/posts/:id/media/:name", bodyLimit({
    maxSize: maxImageBytes,
    onError: (context) => context.json({ error: { code: "too_large", message: "Images may be at most 10 MB." } }, 413),
  }));

  app.openapi(createRoute({
    method: "get", path: "/v1/posts/{id}/media", operationId: "listMedia", tags: ["Media"], security,
    request: { params: idParam },
    responses: { 200: json(z.object({ media: z.array(mediaSchema) }), "Images of the post, by name"), 401: errors[401], 403: errors[403], 404: errors[404] },
  }), async (context) => {
    const { id } = context.req.valid("param");
    await getPost(db, id);
    return context.json({ media: (await listMedia(db, id)).map(serializeMedia) }, 200);
  });

  app.openapi(createRoute({
    method: "get", path: "/v1/posts/{id}/proposal", operationId: "getProposal", tags: ["Proposed updates"], security,
    description: "The proposed update to a live post, with its fields, for review.",
    request: { params: idParam },
    responses: { 200: json(proposalSchema, "The proposed update"), 401: errors[401], 403: errors[403], 404: json(errorSchema, "No such post, or no proposed update") },
  }), async (context) => {
    const proposal = await getProposal(db, context.req.valid("param").id);
    return context.json(proposalSchema.parse(serializeProposal(proposal)), 200);
  });

  app.openapi(createRoute({
    method: "put", path: "/v1/posts/{id}/proposal", operationId: "proposeUpdate", tags: ["Proposed updates"], security,
    description: "Proposes an update to a scheduled or published post: its fields as they should become, checked against the article contract now. An update to a published post may link to posts that go live later (scheduled, or drafts with a go-live plan; proposal.waits names them): once the owner approves it, it goes live after them. A link to a draft without a plan stays a problem (422). Readers see nothing of it until the owner applies it in the admin. The language and slug stay, images must be the post's own, and a newer proposal replaces the last. With setId, or for a post already in an open change set, it is checked with the set's posts counted as going live with it (so it may link to a new article of the set) and joins the set; only the owner or the set's agent changes a set (403).",
    request: {
      params: idParam,
      body: { required: true, content: { "application/json": { schema: z.object({
        fields: postPatch.describe("The fields to change; the rest stay as they are live"),
        note: z.string().trim().min(1).max(300).describe("Why: what changed and why, shown to the owner"),
        setId: z.uuid().optional().describe("The open change set the update belongs to"),
      }) } } },
    },
    responses: { 200: json(postSchema, "The live post, carrying the proposal"), ...errors },
  }), async (context) => {
    const { fields, note, setId } = context.req.valid("json");
    const { id } = context.req.valid("param");
    const inSet = setId ?? (await getPost(db, id)).changeSet?.id;
    return context.json(serialize(inSet
      ? await proposeInSet(cms, inSet, id, fields, note, context.var.actor)
      : await proposeUpdate(cms, id, fields, note, context.var.actor)), 200);
  });

  app.openapi(createRoute({
    method: "delete", path: "/v1/posts/{id}/proposal", operationId: "discardProposal", tags: ["Proposed updates"], security,
    description: "Withdraws the proposed update: the owner, or the agent that proposed it.",
    request: { params: idParam },
    responses: { 200: json(postSchema, "The post without a proposal"), 401: errors[401], 403: errors[403], 404: errors[404] },
  }), async (context) => context.json(serialize(await discardProposal(db, context.req.valid("param").id, context.var.actor)), 200));

  app.openapi(createRoute({
    method: "post", path: "/v1/posts/{id}/proposal/apply", operationId: "applyProposal", tags: ["Proposed updates"], security,
    description: "The owner, signed in to the admin, applies the proposed update as reviewed: the live post takes its fields and today's update date. An update that links to posts not live yet (proposal.waits) is approved instead (proposal.approval) and the scheduler applies it, as the scheduler, once they are all live; until then it can be discarded or replaced, which ends the approval. One that failed (proposal.approval.failedAt) is approved again the same way. Tokens are refused, also with posts:publish. Refused when the proposal changed after the review (409 changed_since_review) or the live post changed after the proposal (409 live_changed).",
    request: {
      params: idParam,
      body: { required: true, content: { "application/json": { schema: z.object({ contentHash: z.string().describe("The proposal's contentHash as the owner reviewed it") }) } } },
    },
    responses: { 200: json(postSchema, "The updated live post"), 401: errors[401], 403: json(errorSchema, "Not the owner"), 404: errors[404], 409: errors[409], 422: errors[422] },
  }), async (context) => context.json(serialize(await applyProposal(
    cms, context.req.valid("param").id, context.req.valid("json").contentHash, context.var.actor,
  )), 200));

  const binary = z.string().openapi({ type: "string", format: "binary" });
  app.openapi(createRoute({
    method: "put", path: "/v1/posts/{id}/media/{name}", operationId: "uploadMedia", tags: ["Media"], security,
    description: "Stores an image the post's Markdown references as media/<slug>/<name>. Sending the same name again replaces it. Tokens add images to drafts only (403 live_post).",
    request: {
      params: idParam.extend({ name: z.string() }),
      body: { required: true, content: { "image/png": { schema: binary }, "image/jpeg": { schema: binary }, "image/webp": { schema: binary } } },
    },
    responses: { 200: json(mediaSchema, "The stored image"), 401: errors[401], 403: errors[403], 404: errors[404], 413: json(errorSchema, "Larger than 10 MB"), 422: json(errorSchema, "Not a valid image or name") },
  }), async (context) => {
    const { id, name } = context.req.valid("param");
    await getPost(db, id);
    const bytes = new Uint8Array(await context.req.arrayBuffer());
    const row = await uploadMedia(cms, id, name, bytes, context.req.header("content-type") ?? "", context.var.actor);
    return context.json(serializeMedia(row), 200);
  });

  return app;
}
