// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Clemens Kressmann
//
// Change sets (sets/service.ts) over the API. Agents (tokens) create, fill,
// read and withdraw sets with the posts scopes; approving and applying are the
// signed-in owner's only, whatever a token's scopes, and a token that tries is
// recorded in the audit log.
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { recordAudit } from "../audit/log";
import { requireOwner, requireScope, type AuthVariables } from "../auth/tokens";
import { changeSets } from "../db/schema";
import type { Cms } from "../media/service";
import { currentSetHash } from "../sets/members";
import {
  addMember, applySet, approveSet, checkSet, createSet, getSet, listSets, removeMember, withdrawSet,
  type ChangeSet, type MemberCheck,
} from "../sets/service";
import { errorSchema, validationHook } from "./errors";
import { linkWaitSchema, postSchema, serializeWaits, serializer } from "./posts";
import { postFields } from "../posts/fields";

const json = <T extends z.ZodType>(schema: T, description: string) => ({ description, content: { "application/json": { schema } } });
const errors = {
  401: json(errorSchema, "Missing or invalid token"),
  403: json(errorSchema, "The token lacks the required scope, or the change needs the owner or the set's agent"),
  404: json(errorSchema, "No such set or post"),
  409: json(errorSchema, "Conflicts with the set's state or another set"),
  422: json(errorSchema, "A post of the set does not meet the article contract"),
};
const idParam = z.object({ id: z.uuid() });
const security = [{ bearer: [] }];

const statusSchema = z.enum(["open", "approved", "applied", "withdrawn", "outdated"])
  .describe("open: waiting for the owner; approved: the owner's approval covers the set as it is (it goes live at publishAt, or once the posts it waits for are live); applied: live; withdrawn; outdated: a live post of the set changed after its update was proposed, so it cannot be approved until the agent pushes the update again");

const memberSchema = z.object({
  post: postSchema,
  kind: z.enum(["draft", "proposal", "missing"]).describe("draft: published as it is; proposal: the live post takes its proposed update; missing: a live post without one, which keeps the set from going live"),
  proposal: postFields.nullable().describe("The proposed update's fields, for a live post that has one"),
  addedBy: z.string(),
  addedAt: z.iso.datetime(),
  check: z.object({
    problems: z.array(z.string()).describe("What the article contract refuses, inside the set"),
    waits: z.array(linkWaitSchema).describe("Posts outside the set it links to that go live later (scheduled, or drafts with a go-live plan): a set to go live when approved waits for them"),
    links: z.array(z.uuid()).describe("The posts of the set this one links to"),
    rendition: z.object({
      heading: z.string(), html: z.string(), toc: z.array(z.object({ id: z.string(), text: z.string() })), readingMinutes: z.number().int(),
      titleImage: z.object({ src: z.string(), srcset: z.string(), sizes: z.string(), width: z.number().int(), height: z.number().int(), alt: z.string() }).nullable(),
    }).nullable().describe("The post as it goes live with the set: the draft, or the live post with its update"),
  }).nullable().describe("The contract inside the set; only on GET /v1/sets/{id} of an open set"),
}).openapi("ChangeSetMember");

const setSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  note: z.string().describe("Why the agent proposes the set, shown to the owner"),
  createdBy: z.string().describe("token:<name>[ on <device>] for an agent, github:<login> for the owner"),
  createdAt: z.iso.datetime(),
  publishAt: z.iso.datetime().nullable().describe("When the set goes live once approved; null: as soon as the owner approves it"),
  status: statusSchema,
  hash: z.string().describe("Names every post of the set as it is now and the go-live time; the owner approves the set by it"),
  approval: z.object({
    approvedBy: z.string(), approvedAt: z.iso.datetime(),
    current: z.boolean().describe("Whether it covers the set as it is now; any change to a post, a post added or removed, or another time leaves it lapsed. Always true once applied: the set went live as approved."),
  }).nullable(),
  refusal: z.object({ code: z.string(), message: z.string(), problems: z.array(z.string()), at: z.iso.datetime().describe("When the refusals began") }).nullable()
    .describe("Why applying the approved set is refused; nothing of it went live. The scheduler tries a due or waiting set again every round (a waiting set again clears this) until its refusals have lasted 30 minutes, then it fails (failedAt). Cleared by the next approval, or by trying it again (POST /v1/sets/{id}/apply) once it can go live or wait again."),
  failedAt: z.iso.datetime().nullable().describe("When the scheduler gave up on the approved set: its refusal lasted 30 minutes, or (refusal code wait_expired) it still waited 14 days after the approval for a draft that goes live only once the owner approves it. Not tried again until the owner tries it again (apply) or approves it again."),
  waits: z.array(linkWaitSchema).describe("For an approved set to go live when approved: the posts outside it that it links to and that are not live yet, as the scheduler last checked. The scheduler applies the set once they are all live. Empty otherwise."),
  appliedAt: z.iso.datetime().nullable(),
  appliedRevision: z.number().int().nullable().describe("The site revision that put the set live"),
  withdrawnAt: z.iso.datetime().nullable(),
  members: z.array(memberSchema),
  problems: z.array(z.string()).nullable().describe("Everything that keeps the set from being approved, each post's problems named by it; only on GET /v1/sets/{id} of an open set"),
}).openapi("ChangeSet");

const iso = (date: Date | null) => date?.toISOString() ?? null;
const memberCheck = (check: MemberCheck | undefined) => check ? { ...check, waits: serializeWaits(check.waits) } : null;

function setSerializer(siteUrl?: string) {
  const post = serializer(siteUrl);
  return (set: ChangeSet, checked?: { problems: string[]; members: Map<string, MemberCheck> }) => setSchema.parse({
    ...set,
    createdAt: set.createdAt.toISOString(), publishAt: iso(set.publishAt),
    approval: set.approval && { ...set.approval, approvedAt: set.approval.approvedAt.toISOString() },
    refusal: set.refusal && { ...set.refusal, at: set.refusal.at.toISOString() },
    failedAt: set.failedAt?.toISOString() ?? null,
    waits: serializeWaits(set.waits),
    appliedAt: iso(set.appliedAt), withdrawnAt: iso(set.withdrawnAt),
    members: set.members.map((member) => ({
      post: post(member.post), kind: member.kind, proposal: member.proposed, addedBy: member.addedBy, addedAt: member.addedAt.toISOString(),
      check: memberCheck(checked?.members.get(member.post.id)),
    })),
    problems: checked?.problems ?? null,
  });
}

export function setRoutes(cms: Cms, siteUrl?: string) {
  const { db } = cms;
  const serialize = setSerializer(siteUrl);
  const app = new OpenAPIHono<{ Variables: AuthVariables }>({ defaultHook: validationHook });
  const byMethod = (context: { req: { method: string } }) => (context.req.method === "GET" ? "posts:read" : "posts:write");

  app.use("/v1/sets", async (context, next) => requireScope(db, byMethod(context))(context, next));
  app.use("/v1/sets/:id", async (context, next) => requireScope(db, byMethod(context))(context, next));
  app.use("/v1/sets/:id/members", requireScope(db, "posts:write"));
  app.use("/v1/sets/:id/members/:postId", requireScope(db, "posts:write"));
  // A token trying to approve or apply is refused whatever its scopes, and the attempt is recorded.
  const ownerOnly = requireOwner(db, async (context, caller) => {
    const id = context.req.param("id") ?? "";
    if (!z.uuid().safeParse(id).success) return;
    const [set] = await db.select({ title: changeSets.title }).from(changeSets).where(eq(changeSets.id, id));
    if (!set) return;
    await recordAudit(db, caller.actor, "set.approval_refused", { setId: id, setHash: await currentSetHash(db, id), subject: set.title });
  });
  app.use("/v1/sets/:id/approve", ownerOnly);
  app.use("/v1/sets/:id/apply", ownerOnly);

  app.openapi(createRoute({
    method: "get", path: "/v1/sets", operationId: "listSets", tags: ["Change sets"], security,
    description: "Change sets, newest first, with their posts and status; the contract's results come with GET /v1/sets/{id}.",
    request: { query: z.object({ state: z.enum(["open", "applied", "withdrawn"]).optional().describe("open includes approved and outdated sets that have not gone live") }) },
    responses: { 200: json(z.object({ sets: z.array(setSchema) }), "Change sets"), 401: errors[401], 403: errors[403] },
  }), async (context) => {
    const sets = await listSets(db, context.req.valid("query"));
    return context.json({ sets: sets.map((set) => serialize(set)) }, 200);
  });

  app.openapi(createRoute({
    method: "post", path: "/v1/sets", operationId: "createSet", tags: ["Change sets"], security,
    description: "Starts a change set: new drafts and proposed updates of live posts that belong together, which the owner reviews and approves as one. Add posts with POST /v1/sets/{id}/members, or propose an update with setId. Nothing goes live without the owner's approval of the whole set.",
    request: {
      body: { required: true, content: { "application/json": { schema: z.object({
        title: z.string().trim().min(1).max(200),
        note: z.string().trim().min(1).max(300).describe("Why: what the set does and why, shown to the owner"),
        publishAt: z.iso.datetime().nullable().describe("When the set goes live once approved; null: as soon as the owner approves it"),
      }) } } },
    },
    responses: { 201: json(setSchema, "The new set"), 401: errors[401], 403: errors[403], 422: json(errorSchema, "A time that is not in the future") },
  }), async (context) => {
    const { title, note, publishAt } = context.req.valid("json");
    return context.json(serialize(await createSet(db, { title, note, publishAt: publishAt ? new Date(publishAt) : null }, context.var.actor)), 201);
  });

  app.openapi(createRoute({
    method: "get", path: "/v1/sets/{id}", operationId: "getSet", tags: ["Change sets"], security,
    description: "The set with every post, its contract result inside the set (the set's posts count as going live with it, at its time), the links between its posts and how each renders, and everything that keeps it from being approved. Renders the posts; saves nothing but image renditions.",
    request: { params: idParam },
    responses: { 200: json(setSchema, "The set"), 401: errors[401], 403: errors[403], 404: errors[404] },
  }), async (context) => {
    const set = await getSet(db, context.req.valid("param").id);
    const open = set.status !== "applied" && set.status !== "withdrawn";
    return context.json(serialize(set, open ? await checkSet(cms, set) : undefined), 200);
  });

  app.openapi(createRoute({
    method: "delete", path: "/v1/sets/{id}", operationId: "withdrawSet", tags: ["Change sets"], security,
    description: "Withdraws the set: the owner, or the agent that created it. Its drafts and proposed updates stay as they are, outside any set; the set is kept as withdrawn.",
    request: { params: idParam },
    responses: { 200: json(setSchema, "The withdrawn set"), 401: errors[401], 403: errors[403], 404: errors[404], 409: errors[409] },
  }), async (context) => context.json(serialize(await withdrawSet(db, context.req.valid("param").id, context.var.actor)), 200));

  app.openapi(createRoute({
    method: "post", path: "/v1/sets/{id}/members", operationId: "addSetMember", tags: ["Change sets"], security,
    description: "Adds a post to the set: a draft, or a live post with its proposed update (422 no_proposal without one). A post is in one open set at a time (409 in_other_set), and a draft with a go-live plan of its own joins none (409 has_go_live_plan). Only the owner or the set's agent; any change lapses the owner's approval of the set.",
    request: { params: idParam, body: { required: true, content: { "application/json": { schema: z.object({ postId: z.uuid() }) } } } },
    responses: { 200: json(setSchema, "The set with the post"), ...errors },
  }), async (context) => context.json(serialize(await addMember(db, context.req.valid("param").id, context.req.valid("json").postId, context.var.actor)), 200));

  app.openapi(createRoute({
    method: "delete", path: "/v1/sets/{id}/members/{postId}", operationId: "removeSetMember", tags: ["Change sets"], security,
    description: "Takes a post out of the set; the draft or proposed update stays as it is. Only the owner or the set's agent.",
    request: { params: idParam.extend({ postId: z.uuid() }) },
    responses: { 200: json(setSchema, "The set without the post"), 401: errors[401], 403: errors[403], 404: errors[404], 409: errors[409] },
  }), async (context) => {
    const { id, postId } = context.req.valid("param");
    return context.json(serialize(await removeMember(db, id, postId, context.var.actor)), 200);
  });

  app.openapi(createRoute({
    method: "post", path: "/v1/sets/{id}/approve", operationId: "approveSet", tags: ["Change sets"], security,
    description: "The owner, signed in to the admin, approves the set as reviewed (its hash). A set whose posts do not all meet the contract is refused (422) and nothing is stored; a set changed after the review is refused (409 changed_since_review), as is an outdated one (409 outdated). The approval carries out the set's plan: without a time, or once it has passed, every post goes live in one transaction with one site revision; with a time, the scheduler applies it then. A set to go live when approved that links to posts outside it going live later (scheduled, or drafts with a go-live plan) stays approved with what it waits for (waits), and the scheduler applies it once they are all live. If going live is refused, nothing of it goes live, the approval stands and the set names the refusal. Tokens are refused, also with posts:publish, and the attempt is recorded.",
    request: { params: idParam, body: { required: true, content: { "application/json": { schema: z.object({ hash: z.string().describe("The set's hash as the owner reviewed it") }) } } } },
    responses: { 200: json(setSchema, "The approved set: applied when it was to go live now"), 401: errors[401], 403: json(errorSchema, "Not the owner"), 404: errors[404], 409: errors[409], 422: errors[422] },
  }), async (context) => context.json(serialize(await approveSet(cms, context.req.valid("param").id, context.req.valid("json").hash, context.var.actor)), 200));

  app.openapi(createRoute({
    method: "post", path: "/v1/sets/{id}/apply", operationId: "applySet", tags: ["Change sets"], security,
    description: "The owner applies an approved set now, such as one whose going live was refused before: every post goes live in one transaction with one site revision, or none does (422 with every post's problems, kept on the set). Refused unless the owner's approval covers the set as it is (409 approval_required, approval_lapsed), and while it waits for posts outside it to go live (409 waiting, which is no refusal: a failed set that now waits again clears its refusal, and the scheduler takes it up again with its wait counted from now). Tokens are refused, also with posts:publish, and the attempt is recorded.",
    request: { params: idParam },
    responses: { 200: json(setSchema, "The applied set"), 401: errors[401], 403: json(errorSchema, "Not the owner"), 404: errors[404], 409: errors[409], 422: errors[422] },
  }), async (context) => context.json(serialize(await applySet(cms, context.req.valid("param").id, context.var.actor)), 200));

  return app;
}
