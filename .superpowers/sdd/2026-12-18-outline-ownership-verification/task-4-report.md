# Task 4 report: User-facing API and policies

Status: DONE. Commit `72f2e6d11 feat(verification): add verification API`.

## What was implemented

- `plugins/verification/server/index.ts`: registers the router with `Hook.API` (plugin.json config spread) and imports `./policies` for its side effect.
- `plugins/verification/server/policies.ts` (cancan, `Document` subject, synchronous):
  - `verificationAssign`: `can(actor, "manageUsers", document)` or (team admin and the collection is not personal). The `!isPersonal` guard was needed: without it `server/policies/document.test.ts > personal collection > should allow nothing for a workspace admin` failed, because these abilities now appear in every serialized document policy.
  - `verificationFlag`: `can(actor, "read", document)`.
  - `verificationClaim`: `can(actor, "update", document)`.
- `plugins/verification/server/api/schema.ts`: zod schemas for info, assign (refine: not both user and group owner), claim, verify, flag (reason trimmed, 1–1000), setPeriod (months int 1–24 or null; refine: not both documentId and collectionId).
- `plugins/verification/server/VerificationService.ts`:
  - `VerificationActor { actorId, teamId, ip?, authType?, transaction }`, plus `actorFromContext(ctx)`.
  - `lockForDocument(document, transaction)`: `SELECT id FROM "documents" WHERE id = :id FOR UPDATE`, then `findOrBuildForDocument` inside the transaction. Concurrent first writes run one after the other, which fixes the Task 1 gap. A raw query is used because `Document.unscoped()` still adds default-scope LEFT JOINs, and `FOR UPDATE` fails on those.
  - `verify`, `flag`, `assign`, `claim`, `applyUnowned(verification, actor, document?)`, `setDocumentPeriod`, `setPeriod(collectionId | null, months, actor)` and `getPeriod(teamId, collectionId | null, transaction?)`. `setPeriod` locks the collection row (or the team row for the workspace) before find/create/destroy.
  - Events are written with `Event.create(..., { transaction })`. The model's `AfterSave` hook queues them through `afterCommit`, so they reach the queue only after commit and are also kept in the audit table. Data is `{ status, reasonKind? }`.
  - `applyUnowned`: clears both owner fields, sets `unownedAt = now`, moves `verified` to `unverified`, saves, and emits `owner_change` (plus `unverify` if the status changed). If no document is passed, it loads one (paranoid: false) to get `collectionId`. Task 5 can call `applyUnowned(verification, { actorId, teamId, transaction })`.
  - `assign` semantics: `undefined` keeps a field and `null` clears it. Setting a user owner clears the group owner, and the other way round. Only owners or backups that change are checked with `canEdit` (400 if they can't edit). Users must be in the team and not suspended, and groups must be in the team. No change means no save and no event. Owned to unowned goes through `applyUnowned`, which emits one `owner_change`. Any other change saves, clears `unownedAt` when owned, and emits `owner_change`.
  - `verify`: `canVerify` or 403. It reloads the document in the transaction for `contentHash` and clears all outdated fields.
  - `flag`: sets `outdated`/`flag`/text/`outdatedById`/`outdatedAt = now` (this overwrites an earlier reason) and emits `documents.flag`, then `documents.outdate` with `reasonKind: "flag"`.
- `plugins/verification/server/presenters/verification.ts`: `presentVerification(verification, document, user): Promise<VerificationInfo>`. Names are looked up with `paranoid: false`. When the document is ineligible, `eligible: false` and every ability is false. Abilities: verify = `canVerify`; flag = `verificationFlag`; assign = setPeriod = `verificationAssign`; claim = not owned and `verificationClaim`.
- `plugins/verification/server/api/verifications.ts`: every route is POST with `auth()`, and writes use `transaction()`. `flag` uses `rateLimiter(RateLimiterStrategy.TenPerHour)`. On writes, `loadEligibleDocument` checks the route's policy first (403), then eligibility (400). Verify checks `read`, then eligibility, then `canVerify` (403).

## Deviation (needs a decision)

`verifications.setPeriod` with `collectionId`, or with neither id (workspace), has no document, so it cannot return a `VerificationInfo`. It returns `{ data: { months: number | null, effective: number } }`, the same shape Task 9 plans for `verifications.periods`. Task 9 can reuse `VerificationService.getPeriod`. With `documentId` it returns `VerificationInfo` as specified. A personal collection returns 400.

## Tests

`plugins/verification/server/api/verifications.test.ts` has 33 tests. They cover every required case: info for a new document, info 403/401, info on a draft (eligible false, no abilities); verify 403 when Unowned, owner verifies (verifiedBy, hash equals contentHash of the reloaded document, outdated fields cleared, one `documents.verify` event), a backup-group member can verify, a plain editor gets 403; assign by a plain editor 403, an owner who can't edit 400, a backup group that can't edit 400, both owners 400, an admin assigns a group owner and backup (one `owner_change`), a collection manager assigns a user, removing the owner makes the document Unowned and Unverified (`unownedAt` set, one `owner_change`, one `unverify`); claim by an editor, then a second claim 400, claiming for your own group, a group you don't belong to 400, a viewer 403, and two claims racing (one 200, one 400, exactly one row); flag by a viewer (reason trimmed, events `flag` then `outdate`), an empty reason 400, more than 1000 characters 400, a non-reader 403; setPeriod 25 400, both ids 400, a document override set and removed, a plain editor 403 on a document, a collection manager sets and removes a collection period, a plain member 403, an admin sets the workspace period twice (one row), a non-admin 403 on the workspace; every write on a draft 400 with no row created.

RED: `yarn test plugins/verification/server/api/verifications.test.ts` reported `Test Files 1 failed (1) / Tests 33 failed (33)` (the routes did not exist yet).

GREEN: the same command reported `Test Files 1 passed (1) / Tests 33 passed (33)`.

Regression checks:
- `yarn test server/policies server/presenters`: 12 files, 142 passed.
- `server/routes/api/documents/documents.test.ts` and `plugins/webhooks/server/api/webhookSubscriptions.test.ts`: passed.
- `plugins/verification/server/VerificationRules.test.ts`: 19 passed.
- `yarn tsc`: clean.
- `oxlint --type-aware plugins/verification`: clean.
- `oxfmt` applied.

## Files

- plugins/verification/server/index.ts
- plugins/verification/server/policies.ts
- plugins/verification/server/VerificationService.ts
- plugins/verification/server/api/schema.ts
- plugins/verification/server/api/verifications.ts
- plugins/verification/server/api/verifications.test.ts
- plugins/verification/server/presenters/verification.ts

## Self-review findings and concerns

- The three new abilities now appear in the `policies` of every document API response, because cancan `serialize` includes all `Document` abilities. This is harmless and could help Task 7, but it changes the payload.
- An admin with no read access to a private-collection document can assign through `verificationAssign`, but cannot call `verifications.info`, because info needs `read`. This matches the brief ("or the actor is an admin"). The spec's admin rights may or may not be meant to reach private collections.
- The workspace `setPeriod` holds a short `FOR UPDATE` lock on the team row for the length of the request, so other writes to the team row wait briefly.
- The presenter runs inside the request before commit, and its lookups run outside the transaction. It uses the in-memory verification, so the result is correct. Collection and workspace `setPeriod` read back inside the transaction.
- A new flag on a document that is already Outdated replaces the earlier reason and `outdatedAt`.
