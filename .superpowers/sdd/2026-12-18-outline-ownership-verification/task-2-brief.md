> **From the plan header.** Its Global Constraints bind this task. The
> rest is context for the whole plan, not work for this task: your
> requirements are the Task 2 section after the line of dashes.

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

### Task 2: Verification rules

**Files:**
- Create: `plugins/verification/server/VerificationRules.ts`
- Test: `plugins/verification/server/VerificationRules.test.ts`

**Interfaces:**
- Consumes: Task 1 models and shared types.
- Produces (static class `VerificationRules`):
  - `contentHash(document: Document): string`. This is the SHA-256 hex digest of `JSON.stringify({ title: document.title, content: document.content })`. The document must be loaded from the database, never built in memory, so that JSONB key order is stable.
  - `isEligible(document: Document): Promise<boolean>`. It applies the eligibility rule from Global Constraints and loads `document.collection` if it isn't already loaded.
  - `effectivePeriodMonths(verification: DocumentVerification, document: Document): Promise<number>`. The document override wins, then the collection row, then the team row, then `DefaultVerificationPeriodMonths`.
  - `validUntil(verification: DocumentVerification, document: Document): Promise<Date | null>`. It returns `null` when `verifiedAt` is null, and `addMonths(verifiedAt, effective)` otherwise.
  - `isOwner(user: User, verification: DocumentVerification): Promise<boolean>`. This is true for the owner user, or for an active member of the owner group.
  - `canVerify(user: User, verification: DocumentVerification): Promise<boolean>`. This is `isOwner`, or active membership in the backup group, and the document must be owned.
  - `canEdit(subject: User | Group, document: Document): Promise<boolean>`.
    - For a user, this is `can(user, "update", document)`, with the document loaded under `withMembership` scoped to that user.
    - For a group, it is true when any of these holds: the collection's `permission` is `read_write`; a `GroupMembership` exists on the document with `read_write` or `admin`; or a `GroupMembership` exists on the collection with `read_write` or `admin`.

- [ ] **Step 1: Write failing tests** (use the factories `buildDocument`, `buildUser`, `buildGroup`, `buildGroupUser`, `buildCollection`, `buildPersonalCollection`, `buildDraftDocument`):
  - `contentHash` is equal for two loads of the same document. It changes when the title changes, and when the content changes. It does **not** change when `icon` or `fullWidth` changes.
  - `isEligible` is false for a draft, a template, a document in a personal collection, an archived document and a deleted one. It is true for a published document in a shared collection.
  - `effectivePeriodMonths` returns 6 with no rows. With a team row of 12 it returns 12. With a collection row of 3 it returns 3. With a document override of 1 it returns 1.
  - `validUntil` is null when the document has never been verified. When verified on 2026-01-31 with a 1-month period, it returns 2026-02-28.
  - `canVerify` is true for the owner user, for an owner-group member and for a backup-group member. It is false for a suspended owner-group member, for a non-member, and for anyone when the document is Unowned.
  - `canEdit` is false for a group with only read membership on a collection whose `permission` is null.
- [ ] **Step 2: Run** `yarn test plugins/verification/server/VerificationRules.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `VerificationRules`.** Use `date-fns` `addMonths` (it's already a dependency) and Node `crypto`.
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Commit**: "feat(verification): add verification rules".

