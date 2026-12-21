> **From the plan header.** Its Global Constraints bind this task. The
> rest is context for the whole plan, not work for this task: your
> requirements are the Task 6 section after the line of dashes.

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

### Task 6: Service API for outline-kms

**Files:**
- Create: `plugins/verification/server/api/service.ts` (mounted on the same router as Task 4)
- Create: `plugins/verification/server/presenters/serviceItem.ts`
- Modify: `plugins/verification/server/api/schema.ts`
- Test: `plugins/verification/server/api/service.test.ts`

**Interfaces:**
- Produces `interface VerificationServiceItem { documentId: string; title: string; url: string; collectionName: string; status: VerificationStatus; validUntil: string | null; outdatedAt: string | null; outdatedReason: VerificationInfo["outdatedReason"]; unownedAt: string | null; owners: { name: string; email: string }[] }`, exported from `plugins/verification/shared/types.ts`.
  - `owners` holds the owner user, or every active member of the owner group. Admin digests need admin emails too, which come from `verifications.serviceAdmins`.
- Routes, all `POST` with `auth({ role: UserRole.Admin })`. These don't check per-document read access and work across the whole team. Only eligible documents are included.

| Route | Body | Returns |
|---|---|---|
| `verifications.serviceExpired` | `{}` | `VerificationServiceItem[]` with status `verified` or `unverified`, `verifiedAt` set, and `validUntil <= now` |
| `verifications.serviceChanged` | `{ since: ISO string, kind: "outdated" \| "unowned" }` | items with `outdatedAt >= since` (status still `outdated`), or with `unownedAt >= since` and still unowned |
| `verifications.serviceInfo` | `{ documentId }` | one `VerificationServiceItem` |
| `verifications.serviceAdmins` | `{}` | `{ name, email }[]` of active admins |
| `verifications.markOutdated` | `{ documentId, reasonKind: "expired" \| "drift", reasonText?: string }` | Sets `outdated` unless it already is (no-op, 200). Emits `documents.outdate`. The schema uses `.strict()`, so unknown fields such as `status` return 400. |

- [ ] **Step 1: Write failing tests**:
  - non-admin gets 403 on every service route.
  - `serviceExpired` lists a document verified 7 months ago under the default period. It does not list one verified 5 months ago, one never verified, an archived one, or one in a personal collection. After the archived one is restored, it is listed.
  - `serviceExpired` includes a document in a private collection the admin isn't a member of.
  - `markOutdated` sets `outdated` with kind `expired`, and calling it on an already Outdated document keeps the original reason. A body with `{ status: "verified" }` returns 400. No sequence of service calls ever yields `verified`.
  - for a group owner with two members (one suspended), `owners` lists only the active member.
  - `serviceChanged` with `kind: "unowned"` returns only documents made Unowned since `since`.
- [ ] **Step 2: Run** `yarn test plugins/verification/server/api/service.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use paginated, team-scoped queries on `document_verifications` joined to `documents`. Compute `validUntil` with `VerificationRules`.
- [ ] **Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Commit**: "feat(verification): add service API for outline-kms".

