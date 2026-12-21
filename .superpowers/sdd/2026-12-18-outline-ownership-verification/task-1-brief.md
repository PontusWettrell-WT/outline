> **From the plan header.** Its Global Constraints bind this task. The
> rest is context for the whole plan, not work for this task: your
> requirements are the Task 1 section after the line of dashes.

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

### Task 1: Data model

**Files:**
- Create: `server/migrations/20261218090000-create-document-verifications.js`
- Create: `server/models/DocumentVerification.ts`
- Create: `server/models/VerificationPeriod.ts`
- Create: `server/models/DocumentVerification.test.ts`
- Create: `plugins/verification/plugin.json`
- Create: `plugins/verification/shared/types.ts`
- Modify: `server/models/index.ts` (export both models)
- Modify: `server/test/factories.ts` (add `buildDocumentVerification`)

**Interfaces:**
- Produces (shared, `plugins/verification/shared/types.ts`):
  - `enum VerificationStatus { Verified = "verified", Unverified = "unverified", Outdated = "outdated" }`
  - `enum OutdatedReasonKind { Flag = "flag", Expired = "expired", Drift = "drift" }`
  - `const DefaultVerificationPeriodMonths = 6`, `const MinVerificationPeriodMonths = 1`, `const MaxVerificationPeriodMonths = 24`
  - `interface VerificationPersonRef { id: string; name: string }`
  - `type VerificationOwnerRef = { type: "user"; id: string; name: string } | { type: "group"; id: string; name: string }`
  - `interface VerificationAbilities { verify: boolean; flag: boolean; assign: boolean; claim: boolean; setPeriod: boolean }`
  - `interface VerificationInfo { documentId: string; eligible: boolean; status: VerificationStatus; owner: VerificationOwnerRef | null; backupOwner: VerificationPersonRef | null; verifiedAt: string | null; verifiedBy: VerificationPersonRef | null; validUntil: string | null; outdatedAt: string | null; outdatedReason: { kind: OutdatedReasonKind; text: string | null; by: VerificationPersonRef | null } | null; periodMonths: number; periodOverrideMonths: number | null; abilities: VerificationAbilities }`
- Produces (models):
  - `DocumentVerification` (table `document_verifications`, `IdModel`, `paranoid: false`): `teamId`, `documentId` (unique), `ownerUserId: string | null`, `ownerGroupId: string | null`, `backupGroupId: string | null`, `status: VerificationStatus` (default `unverified`), `verifiedAt: Date | null`, `verifiedById: string | null`, `verifiedHash: string | null`, `outdatedAt: Date | null`, `outdatedReasonKind: OutdatedReasonKind | null`, `outdatedReasonText: string | null` (max 1000), `outdatedById: string | null`, `unownedAt: Date | null`, `periodMonths: number | null`; `BelongsTo` associations `document`, `ownerUser`, `ownerGroup`, `backupGroup`, `verifiedBy`, `outdatedBy`; getter `isOwned: boolean`.
  - `static findOrBuildForDocument(document: Document, options?: { transaction?: Transaction }): Promise<DocumentVerification>`. It returns the existing row or an unsaved one with defaults. Rows are created lazily on the first write, so no backfill is needed.
  - `VerificationPeriod` (table `verification_periods`, `IdModel`): `teamId`, `collectionId: string | null`, `months: number`. There is a unique index on `(teamId, collectionId)` with `NULLS NOT DISTINCT`. The row with a null `collectionId` is the workspace default.
- Produces (factory): `buildDocumentVerification(overrides: Partial<DocumentVerification> = {}): Promise<DocumentVerification>`. It builds a document when `documentId` is missing.

- [ ] **Step 1: Write the failing test** `server/models/DocumentVerification.test.ts`
  - `it("enforces at most one owner")`: saving with both `ownerUserId` and `ownerGroupId` set rejects with a validation error.
  - `it("findOrBuildForDocument returns an unsaved unverified row for a new document")`: `expect(v.isNewRecord).toBe(true); expect(v.status).toBe(VerificationStatus.Unverified); expect(v.isOwned).toBe(false)`.
  - `it("findOrBuildForDocument returns the stored row")`: build one with `status: Verified`, then call it again and expect the same `id`.
- [ ] **Step 2: Run** `yarn test server/models/DocumentVerification.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3: Write the migration.** Create both tables with FKs to `teams`, `documents` (`ON DELETE CASCADE`), `collections` (`ON DELETE CASCADE`), and `users`/`groups` with **no** cascade. Users and groups are soft-deleted, and the processor in Task 5 must still find the rows. Add indexes on `(teamId, status)`, `ownerUserId`, `ownerGroupId` and `backupGroupId`, plus a unique index on `documentId`. Write `down` as well.
- [ ] **Step 4: Implement the models, `plugin.json` (`{"id":"verification","name":"Verification","priority":0,"description":"Document ownership and verification."}`), the shared types and the factory.** Model-level validation goes in `@BeforeSave` (at most one of `ownerUserId` and `ownerGroupId`; `periodMonths` within 1–24).
- [ ] **Step 5: Migrate and run.** Run `NODE_ENV=test yarn sequelize db:migrate` and then `yarn test server/models/DocumentVerification.test.ts`. Expected: PASS.
- [ ] **Step 6: Commit**: "feat(verification): add document verification and period models".

