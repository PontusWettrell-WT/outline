> **From the plan header.** Its Global Constraints bind this task. The
> rest is context for the whole plan, not work for this task: your
> requirements are the Task 4 section after the line of dashes.

# Document Ownership and Verification (Outline fork) Implementation Plan

**Goal:** Add Document Owner, Backup Owner, Verification Status (Verified / Unverified / Outdated), Verification Periods, flagging, the status badge, popover and Outdated banner to the self-hosted Outline fork, plus the service API that outline-kms uses.

**Architecture:** Server logic lives in a new plugin `plugins/verification/` (API router, policies, event processor). Two new Sequelize models live in `server/models/` because Outline only registers models there. Client UI components live in `app/components/Verification/` (new files; Outline's jsdom test project only covers `app/`), the settings registration in `plugins/verification/client/`; existing core Outline files get only small mount points (badge, banner, collection setting) plus event-name declarations and webhook delivery cases. Whether a Verified document has changed is decided by comparing a hash of its title and content against the hash stored at verification time, so display-only changes and asynchronous event timing cannot produce wrong results.

**Tech Stack:** TypeScript, Koa + `@koa/router`, Sequelize / sequelize-typescript, Zod schemas, Vitest, React + MobX + styled-components.

**Spec:** `/Users/pontuswettrell/WT-Project/outline-kms/docs/specs/2026-12-18-ownership-and-verification-design.md` (read it before starting; terms are defined in `/Users/pontuswettrell/WT-Project/outline-kms/CONTEXT.md`). The companion plan for outline-kms is `2026-12-18-outline-kms-notifications.md` in this folder and depends on Task 6 of this plan.

**Repo:** `/Users/pontuswettrell/WT-Project/outline`. Work on branch `feature/ownership-verification`. The working tree shows ~2,700 files as modified because of file-mode changes only; always commit by explicit path (`git add -- <paths> && git commit -m "…" -- <paths>`), never `git add -A`.

## Global Constraints

- Follow `/Users/pontuswettrell/WT-Project/outline/AGENTS.md`: no new `.md` files in the repo; strict TypeScript, no `any`, avoid `as`/`!`; JSDoc on every export; curly braces on every `if`; named exports for new components/classes; empty line above comments; tests collocated as `.test.ts`; server tests using `vi.mock` start with `// @vitest-isolate true`.
- UI strings: US English, full sentences; do not add translation strings manually.
- Run a single test file with `yarn test <path>`; run `yarn tsc` and `yarn lint` before each commit.
- Statuses: exactly `verified`, `unverified`, `outdated`. Outdated reason kinds: `flag`, `expired`, `drift`.
- Verification Period unit: whole months, 1–24. Workspace default when nothing is set: **6**.
- Names must not reuse `ownerId` (it already means "owner of a personal collection"). Use `ownerUserId`, `ownerGroupId`, `backupGroupId`.
- The mark-Outdated call can only lower trust. No API, processor or key may set `verified` except a person through `verifications.verify`.
- Eligible documents only: published (`publishedAt` set), not a template, in a collection that is not personal (`collection.ownerId` null), not archived, not deleted.
- Being an owner grants no access. Owners and Backup Owners must be able to edit the document at assignment/claim time.

## Review Focus

1. **Verify pressed while the editor still holds an unsaved batch.** The later save must turn the document Unverified. Tested in Task 5.
2. **An edit event processed after a later Verify.** The document must stay Verified because its hash matches. Tested in Task 5.
3. **Icon or full-width change on a Verified document.** It must stay Verified. Tested in Task 5.
4. **Service key trying to raise trust.** `markOutdated` on any state never yields `verified`, and there is no request field that could. Tested in Task 6.
5. **Archived, trashed or personal-collection documents.** They are never listed as expired or unowned, and restoring an archived document brings its previous state back. Tested in Task 6.

---

### Task 4: User-facing API and policies

**Files:**
- Create: `plugins/verification/server/policies.ts`
- Create: `plugins/verification/server/api/schema.ts`
- Create: `plugins/verification/server/api/verifications.ts`
- Create: `plugins/verification/server/presenters/verification.ts`
- Create: `plugins/verification/server/index.ts` (registers the API with `Hook.API`, and imports `./policies` for its side effect)
- Test: `plugins/verification/server/api/verifications.test.ts`

**Interfaces:**
- Consumes: Task 1, Task 2, and the Task 3 event names (emit through `Event.schedule` with `actorId`, `teamId`, `documentId`, `collectionId`, `data`).
- Produces policies (cancan `allow`, `Document` subject, synchronous; async facts go in the route):
  - `verificationAssign`: `can(actor, "manageUsers", document)` or the actor is an admin.
  - `verificationFlag`: `can(actor, "read", document)`.
  - `verificationClaim`: `can(actor, "update", document)`.
- Produces `presentVerification(verification: DocumentVerification, document: Document, user: User): Promise<VerificationInfo>`.
- Produces routes, all `POST`, all `auth()`, all returning `{ data: VerificationInfo }`. An ineligible document returns `eligible: false`, all abilities false, and rejects every write with 400.

| Route | Body | Rule |
|---|---|---|
| `verifications.info` | `{ documentId }` | needs `read` |
| `verifications.assign` | `{ documentId, ownerUserId?: string \| null, ownerGroupId?: string \| null, backupGroupId?: string \| null }` | `verificationAssign`. New owner and backup must pass `VerificationRules.canEdit`. Removing the owner applies `VerificationService.applyUnowned` (defined in this task). Emits `documents.owner_change`. |
| `verifications.claim` | `{ documentId, groupId?: string }` | `verificationClaim`. Only when not owned (400 otherwise). `groupId` must be a group the actor belongs to and that passes `canEdit`. Emits `documents.owner_change`. |
| `verifications.verify` | `{ documentId }` | `canVerify`, otherwise 403. Sets `verified`, `verifiedAt=now`, `verifiedById`, `verifiedHash=contentHash(reloaded document)`, and clears the outdated fields. Emits `documents.verify`. |
| `verifications.flag` | `{ documentId, reason: string (1–1000, trimmed) }` | `verificationFlag`. Signed-in users only (`auth()` already excludes share-link readers). `rateLimiter(RateLimiterStrategy.TenPerHour)`. Sets `outdated` with kind `flag`, the text and `outdatedById`. Emits `documents.flag`, then `documents.outdate`. |
| `verifications.setPeriod` | `{ documentId? , collectionId?, months: number \| null }` | Exactly one of `documentId` or `collectionId`, or neither for the workspace. Document: `verificationAssign`. Collection: `can(actor, "update", collection)`. Workspace: admin. `null` removes the override. |

- [ ] **Step 1: Write failing route tests** with `getTestServer()`. At minimum:
  - info returns `status: "unverified", owner: null, eligible: true` for a new document, and 403 for a user who can't read it.
  - verify returns 403 when Unowned. For the owner it returns `status: "verified"` with `verifiedBy.id` equal to the owner. A backup-group member can verify. A plain editor gets 403.
  - assign by a plain editor returns 403. Assigning a user who can't edit returns 400. An admin can assign a group owner.
  - claim by an editor on an Unowned document works. A second claim returns 400.
  - flag by a viewer returns `status: "outdated"` and `outdatedReason.kind: "flag"`. An empty reason returns 400.
  - setPeriod with months 25 returns 400. A collection manager can set a collection period, and a plain member gets 403.
  - every write on a draft returns 400.
- [ ] **Step 2: Run** `yarn test plugins/verification/server/api/verifications.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the schema, policies, presenter, routes and plugin index.** Wrap writes in the `transaction()` middleware. Keep routes thin: put the state transitions in a `plugins/verification/server/VerificationService.ts` with `verify`, `flag`, `assign`, `claim` and `applyUnowned(verification, ctx-like actor info)`. Task 5 reuses `applyUnowned`.
- [ ] **Step 4: Run the tests again.** Expected: PASS.
- [ ] **Step 5: Commit**: "feat(verification): add verification API".

