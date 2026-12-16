# PRD - Change sets: review related article changes once

**Status:** proposed, 2026-12-16
**Component:** CMS service, admin, `hush-cms` CLI, `@clemii/article` contract
**Owner decision needed:** approve this document before implementation

## 1. Problem

Article work rarely touches one post. A new cluster article links to its pillar,
and the pillar gets a link back. Today that costs two review rounds:

1. The new article is a draft with a go-live plan. The owner approves it.
2. Only after it is live can an agent propose the back-link, because a proposal for
   a published post may not link to a post that is not live
   (`posts/contract.ts`: "is not live yet (a draft); publish or schedule it first").

Seen on 2026-12-16: the stack guide (`local-speech-to-text-mac-app`, draft) and the
update of `whisper-vs-parakeet-mac` (proposal) belong together, but the back-link
had to be removed from the proposal and wait for a second review. A cluster of
ten articles means twenty or more separate reviews, each with its own context
switch. That does not scale, and it pushes agents towards splitting work in ways
that make each review harder to judge.

## 2. Goal

One review per piece of work, with security at least as strict as today:

- The owner reviews and approves a **change set**: new drafts and proposed updates
  of live posts that belong together, on one page, with one decision.
- Approving it applies every member together. Links between members are valid.
- Agents still cannot make anything live on their own.

Non-goals: multiple reviewers or roles, scheduling a set at different times per
member (a set has one go-live time), editing members inside the set page (each
post keeps its own editor), changing images inside a proposal (unchanged rule).

## 3. What exists and stays

| Mechanism | Where | Kept as is |
|---|---|---|
| Agent tokens create drafts and proposals only | `auth/tokens.ts`, scopes | yes |
| Approval bound to content by hash | `post_approvals.content_hash`, `posts/approval.ts` | yes, extended to the set |
| Proposals for scheduled or published posts | `post_proposals`, `/v1/posts/{id}/proposal` | yes, a proposal can be a member |
| Go-live plan carried out by the approval | `post_go_live_plans`, `approvePost` | yes, the set has one plan |
| Contract check on push | `posts/contract.ts`, `renderArticle` | yes, plus set-aware links |
| Audit log | `audit_log` | yes, new entries for sets |

## 4. Requirements

### R1 Change set
A change set has an id, a title, a note (why, at most 300 characters like a
proposal note), the token or admin that created it, a status
(`open`, `approved`, `applied`, `withdrawn`, `outdated`) and one go-live plan
(`now` or a time). Members are posts: a draft (its current content) or a live post
with its current proposal. A post belongs to at most one open set.

### R2 Creating and filling a set (agents)
- `hush-cms sets create --title <t> --note <why> [--go-live now|<time>]` returns the id.
- `hush-cms posts push <file> --set <id>` adds the draft or the proposal it creates
  to the set. Pushing again updates the member and lapses the set's approval (R5).
- `hush-cms sets get <id>` and `sets list` show members, problems and status.
- API: `/v1/sets` (create, list), `/v1/sets/{id}` (get, withdraw),
  `/v1/sets/{id}/members` (add, remove). OpenAPI documented like every route.

### R3 Set-aware contract
The contract runs per member with the set's members counted as live at the set's
go-live time, exactly as `CoPublished` already does for imports. A link from a
member to a post that is neither live nor in the set stays a problem. A set with
any member problem cannot be approved.

### R4 Review page (admin)
`/sets/<id>` in the admin shows, for every member:
- the rendered preview, and for a proposal the rendered before and after, plus the
  existing field and line diff;
- the contract result;
- the links between members, so the owner sees what depends on what.

At the top: title, note, go-live plan, who proposed it, and the combined result of
all checks. One button: "Approve and publish the set" (or "Approve, goes live …").

### R5 Approval bound to the whole set
Approving stores one approval whose hash covers every member's content hash and the
go-live plan, in a defined order. Any member change, a member added or removed, or a
changed plan lapses it, exactly as a post approval lapses today. A live post changed
by the owner after the proposal was made marks the set `outdated` (as proposals
already do) until the agent re-pushes.

### R6 Applying atomically
Applying runs in one database transaction: drafts are published, proposals applied,
`updated` dates set as today, revisions written, then one site revision triggers one
website build. If any member fails its final contract check, nothing is applied and
the set shows why. Scheduled sets are applied by the existing scheduler under the
same rule.

### R7 Security
- Only an admin session can approve or apply a set; tokens can create, fill,
  withdraw and read sets, never approve them. No new token scope grants approval.
- Every create, member change, approval, lapse, apply and withdraw is an audit log
  entry with actor and set hash.
- Withdrawing a set never deletes its drafts or proposals; they become ordinary
  members-less drafts and proposals again.
- Rate limits and request size limits as for posts.

### R8 Closing the loop
When a set is applied, store each member's Search Console baseline (28 days before:
impressions, clicks, average position). The set page shows the same numbers 28 days
after applying, next to the baseline, without judging them.

## 5. Acceptance (journeys)

- CMS-SET-001: an agent creates a set with a new draft and a proposal that links to
  it; both pass the contract inside the set; outside the set the link is a problem.
- CMS-SET-002: the owner approves the set; both go live in one site revision.
- CMS-SET-003: an agent pushes a member after approval; the approval lapses and
  applying is refused until the owner approves again.
- CMS-SET-004: a token cannot approve or apply a set (403), and the attempt is logged.
- CMS-SET-005: a member failing its final check blocks the whole set; nothing changes.
- CMS-SET-006: the owner edits a live member post; the set becomes outdated.
- Admin journeys on desktop, mobile and WebKit for the review page.

## 6. Rollout

1. Service, API, contract and CLI behind the existing scopes; journeys CMS-SET-001
   to 006.
2. Admin review page.
3. hush-seo skill: cluster work goes into one set (profile section 14).
4. Search Console baseline and 28-day view (R8).

Sets are optional: single drafts and proposals keep working unchanged.
