# Final-review fix wave: report

Branch `feature/ownership-verification`. The wave started at 9b17201af and ends at af56b35ab. All 13 findings are fixed.

## Per finding

### 1. API keys, OAuth and MCP could verify (Critical): fixed
- `plugins/verification/server/api/verifications.ts`: `verifications.verify` now uses `auth({ type: AuthenticationType.APP })`, with a comment that points to ADR 0002.
- Test: `verifications.test.ts` › "returns 403 for the owner's API key and keeps the status". The owner's unscoped key gets 403. The status stays Unverified, `verifiedAt` stays null and no `documents.verify` event is created.
- RED: `yarn test plugins/verification/server/api/verifications.test.ts -t "API key"` gave `× … AssertionError: expected 200 to deeply equal 403`. GREEN: 38/38 passed.

### 2. Restoring an old revision kept a document Verified (Critical): fixed
- `VerificationProcessor.ts`: `documents.restore` is added to `applicableEvents` and goes through the same locked hash check. The duplicate `emit` was removed. The processor now calls `VerificationService.emit`, which is now a public static method with JSDoc, placed before the private methods. `actorFor` carries `authType: event.authType`.
- For an archive or trash restore the hash is unchanged, so nothing happens.
- Tests in `VerificationProcessor.test.ts`:
  - "unverifies when an older revision is restored" uses `Revision.buildFromDocument(...)`, then `restoreFromRevision`, `save` and the event. It checks the status is Unverified and that the unverify event has `authType: app`.
  - "stays verified when a document is restored from the trash".
- RED: `× unverifies when an older revision is restored … expected 'verified' to deeply equal 'unverified'`. GREEN: 11/11 passed.

### 3. Admins without read access could assign (Important): fixed
- `policies.ts`: `verificationAssign` is now `can(actor, "manageUsers", document)`. The core rule already covers read access, `isTeamMutable`, admin of a non-personal collection, collection managers and document admins. It also allows the creator of a draft, but drafts are rejected as ineligible anyway.
- Related fix: `VerificationService.findUser` and `findGroup` threw `ValidationError("The user was not found")`. The API error handler matches `/Not found/i` and turned that into a 404. The messages are now "The user must be an active member of this workspace" and "The group must belong to this workspace", so an owner from another team gets a 400.
- Tests in `verifications.test.ts`:
  - "returns 403 for an admin who cannot read the private collection" covers assign, setPeriod (document) and info. All return 403 and no row is created.
  - "returns 400 for an owner from another team".
- RED: `expected 200 to deeply equal 403`, and `expected 404 to deeply equal 400`. GREEN: 40/40 passed.

### 4. Service routes accepted any admin credential (Important): fixed
- `api/service.ts`: every service route now uses `auth({ role: UserRole.Admin, type: AuthenticationType.API })` plus a new `serviceKeyOnly` middleware. It requires a non-empty `ctx.state.auth.scope` (a null key scope becomes `["*"]`) in which every entry is one of the five service route scopes (`/api/verifications.serviceExpired|serviceChanged|serviceInfo|serviceAdmins|markOutdated`).
- Tests in `service.test.ts`: all existing tests now call through `servicePost`, which uses an admin key scoped to the five routes. New tests:
  - An admin browser session gets 403.
  - Admin keys get 403 with each of these scopes: unscoped (null), `["*"]`, `["write"]`, and the five routes plus `/api/documents.list`.
  - An admin key scoped to the service routes gets 200.
  - Cross-team: the other team's expired document is not listed, and `serviceInfo` and `markOutdated` return 404 with the status unchanged.
- RED: 5 failures, each `expected 200 to deeply equal 403`. The cross-team test already passed. GREEN: 24/24 passed.

### 5. Inline comments unverified documents (Important): fixed
- `VerificationRules.contentHash` now hashes `withoutComments(content)`. This removes `comment` marks from text nodes and from `attrs.marks` (images and similar nodes). An empty `marks` key is dropped. Adjacent text nodes that end up with the same marks are joined, because a comment on part of a text node splits it. The helpers sit at the bottom of the file.
- **Stored hashes:** existing `verifiedHash` values were computed the old way. Only dev and test data exists, so there is no migration. A document verified before this change becomes Unverified on its next edit if the old hash included comment marks.
- Tests:
  - `VerificationRules.test.ts` › "ignores comments on text and on images" covers a split text node with comment and bold marks, a resolved comment, and an image with a comment in `attrs.marks`. It checks the hash is the same, and that it differs after a real text change.
  - `VerificationProcessor.test.ts` › "stays verified when a comment is added".
  - The existing "unverifies when content changed" and "unverifies on rename" tests still pass.
- RED: `× ignores comments … expected '9721…' to deeply equal 'f8e3…'` and `× stays verified when a comment is added … expected 'unverified' to deeply equal 'verified'`. GREEN: 32/32 passed.

### 6. markOutdated(expired) did not re-check expiry under the lock (Important): fixed
- `VerificationService.markOutdated`: for `expired`, it computes `VerificationRules.validUntil` inside the locked transaction. It does nothing (200, no event) unless `verifiedAt` is set and `validUntil <= now`. The behaviour for `drift` is unchanged.
- Tests in `service.test.ts`: "does nothing for expired when the document was just verified" and "… never verified".
- RED: `expected 'outdated' to deeply equal 'verified'` and `… 'unverified'`. GREEN: 26/26 passed.

### 7. teamId foreign keys had no ON DELETE CASCADE (Important): fixed
- The migration `20261218090000-create-document-verifications.js` was edited in place: both `teamId` columns now have `onDelete: "CASCADE"`.
- I re-ran it on the test database with `NODE_ENV=test yarn sequelize db:migrate:undo` and then `db:migrate`. `pg_constraint` now shows `confdeltype = c` for `document_verifications_teamId_fkey` and `verification_periods_teamId_fkey`.
- Test: `server/commands/teamPermanentDeleter.test.ts` › "should destroy verification state and periods" (workspace period row plus a document verification).
- RED (old migration applied): `SequelizeForeignKeyConstraintError: … violates foreign key constraint "verification_periods_teamId_fkey"`. GREEN (new migration applied): 7/7 passed.
- **The dev database was not touched**, because the dev server was to be left alone. It still has the old foreign keys. Run `yarn sequelize db:migrate:undo && yarn sequelize db:migrate` there before testing workspace deletion.

### 8. Hardcoded 6 in the expiry SQL: fixed
- `service.ts` now interpolates `DefaultVerificationPeriodMonths`, a numeric constant. It is in the same commit as finding 4 and is covered by the existing serviceExpired tests.

### 9. Claim only for yourself: fixed
- The popover has a "Claim for" select with "Myself" plus the groups the viewer belongs to, loaded with `groups.fetchAll({ userId })`. It only appears when the viewer can claim and belongs to at least one group. Claim sends `{ groupId }` for a group. The server still checks membership and edit access.
- Tests: `assignment.test.ts` › "claims for yourself or for one of your groups" (`buildClaimOptions`, `claimBody`).

### 10. Owner pickers were capped at 100: fixed
- `AssignSection` uses `users.fetchAllIfNeeded()` and `groups.fetchAllIfNeeded()`, which page through everything.
- The new `buildOwnerOptions` and the extended `buildBackupOptions(groups, label, current)` always include the current owner or Backup Owner, even when it has not been loaded.
- Tests in `assignment.test.ts`: "lists people and groups and keeps the current owner selectable" (also checks there are no duplicates) and "keeps the current Backup Owner selectable when it is not loaded".

### 11. "Valid until" only showed for Verified: fixed
- The new `showsValidUntil(info)` returns true for Verified or Unverified when `validUntil` is set. The popover uses it.
- Test: `assignment.test.ts` › "shows Valid until for verified and previously verified documents".
- RED for 9–11: `buildOwnerOptions is not a function` and similar errors, 4 failures. GREEN: 8/8 passed.

### 12. OutdatedNotice was mounted on public shares: fixed
- `Notices.tsx` reads `useShare().isShare` and does not mount `OutdatedNotice` on a share. The badge in `Editor.tsx` was already behind `!shareId`.
- Test: the new collocated `app/scenes/Document/components/Notices.test.tsx` checks the notice shows in the app and is not mounted under `ShareContext` with a `shareId`.
- RED: `expected 'outdated-notice' not to contain 'outdated-notice'`. GREEN: 2/2 passed.

### 13. Unnecessary cast in Editor.tsx: fixed
- `<VerificationBadge document={document} />`. The prop type is `Pick<Document, "id" | "updatedAt">`, and `Template` satisfies it. `tsc` passes.

## Final run
- Tests: `yarn test plugins/verification server/models/DocumentVerification.test.ts plugins/webhooks/server/tasks/DeliverWebhookTask.test.ts app/components/Verification app/scenes/Document/components/Notices.test.tsx server/commands/teamPermanentDeleter.test.ts` gave **Test Files 12 passed (12), Tests 148 passed (148)**.
- `yarn tsc`: exit 0. I checked that it does catch errors by adding a temporary file with a type error, which it reported.
- `yarn lint`: exit 0, 0 errors, warnings only. The only warning in branch code is `service.ts` `respondWithItems` `no-misused-spread`, in code this wave did not change. `Notices.tsx` purity warnings come from the existing `Days` and `new Date()` code.
- `oxfmt --check` on all touched paths: everything is correctly formatted.

## Commits
- 406e7d889 fix(verification): only people can verify
- b86f7383e fix(verification): unverify when an older revision is restored
- 01a962fd8 fix(verification): require read access to assign owners and periods
- 30101a39e fix(verification): accept only a scoped service key on service routes (includes finding 8)
- 4aefc03f1 fix(verification): keep documents verified when comments change
- 4454b0aa1 fix(verification): check expiry again before marking a document expired
- 5d5a59832 fix(verification): delete verification rows with their workspace
- 2193637f6 fix(verification): skip the outdated notice on public shares (includes finding 13)
- af56b35ab fix(verification): claim for a group, pick any owner and show expiry (findings 9, 10, 11)

## Decisions
- **Finding 4 is stricter than the minimum.** The finding asked only for "not null, no `*`". I require that every scope entry is one of the five service route scopes. This follows the spec ("scoped to the plugin's service calls only… Nothing in that scope can verify or assign") and the outline-kms plan, which uses exactly those five route scopes. A broad scope such as `write`, which grants every method, is rejected. The route auth also requires `type: API`, so sessions, OAuth and MCP are refused.
- **Finding 3** relies on core `manageUsers` instead of copying its rules.
- **Error messages:** the owner and group lookup errors were reworded so that they return 400 instead of a 404 caused by the `/Not found/i` match in the error handler.
- **Finding 5** joins adjacent equal-mark text nodes after stripping, so a comment added to part of a text node does not change the hash.
- **Finding 9:** the "Claim for" select is hidden when the viewer belongs to no groups, so the popover looks as before for them.

## Concerns
- The dev database still has the old migration (see 7).
- `markOutdated` for `expired` reads `VerificationPeriod` outside the transaction, through `effectivePeriodMonths`. This is harmless (a read), but a period change at the same moment is not serialized with the lock.
- The verify ability in `verifications.info` (`abilities.verify`) does not look at the auth type. An API-key caller of `info` may see `verify: true`, but the call itself is refused. This only affects the UI hint.
- `AssignSection` now loads every user and group when an assigner opens the popover. That is fine for this workspace size, but it costs more on very large workspaces. `fetchAllIfNeeded` caches the result.
