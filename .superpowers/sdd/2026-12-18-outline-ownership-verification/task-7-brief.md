> **From the plan header.** Its Global Constraints bind this task. The
> rest is context for the whole plan, not work for this task: your
> requirements are the Task 7 section after the line of dashes.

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

### Task 7: Badge and popover

**Files:**
- Create: `app/components/Verification/useVerification.ts`
- Create: `app/components/Verification/VerificationBadge.tsx`
- Create: `app/components/Verification/VerificationPopover.tsx`
- Modify: `app/scenes/Document/components/Editor.tsx` (render `<VerificationBadge document={document} />` beside the `DocumentMeta` at line ~248, imported from `~/components/Verification/VerificationBadge`)

**Interfaces:**
- Produces `useVerification(document: Document): { info: VerificationInfo | undefined; refresh: () => Promise<void>; perform: (route: "verify" | "flag" | "assign" | "claim" | "setPeriod", body: Record<string, unknown>) => Promise<void> }`.
  - It fetches `verifications.info` with `client.post`.
  - It refetches when `document.id` changes, and when `document.updatedAt` changes, waiting 2 seconds so the processor can run first.
  - `perform` posts and then replaces `info` with the response.
- Produces `VerificationBadge` (an `observer` component), which renders nothing when `info.eligible` is false.
- Look must match mockup C, as written in the spec under "UI":
  - The pill shows the status colour and label.
  - `· Owner: <name>` follows it, or `Unverified · No owner`.
  - Clicking opens the popover with the details and the actions that `abilities` allows.
  - Flagging needs a reason text area, and its submit button stays disabled while the reason is empty.
  - Assigning uses Outline's existing user and group pickers.

- [ ] **Step 1: Write a failing test** `app/components/Verification/useVerification.test.ts`. Mock `client.post` (follow existing `app/` hook tests). The hook loads the info. It refetches after `updatedAt` changes (fake timers, 2 s). `perform("verify")` replaces `info` with the response.
- [ ] **Step 2: Run** `yarn test app/components/Verification/useVerification.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the hook, the badge, the popover and the mount point.** Use the existing `Popover`, `Button`, `Text` and `InputSelect` components from `app/components`. Use styled-components and theme colours. Give the popover `aria-label`s.
- [ ] **Step 4: Run the test, `yarn tsc` and `yarn lint`.** Expected: PASS and clean.
- [ ] **Step 5: Commit**: "feat(verification): show verification badge and popover".

