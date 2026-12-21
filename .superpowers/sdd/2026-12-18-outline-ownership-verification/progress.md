# SDD ledger — plan: /Users/pontuswettrell/WT-Project/outline-kms/docs/plans/2026-12-18-outline-ownership-verification.md

Spec: /Users/pontuswettrell/WT-Project/outline-kms/docs/specs/2026-12-18-ownership-and-verification-design.md
Repo: /Users/pontuswettrell/WT-Project/outline, branch feature/ownership-verification (from main 309dd022f)
Follow-on plan (separate ledger, run after this one): /Users/pontuswettrell/WT-Project/outline-kms/docs/plans/2026-12-18-outline-kms-notifications.md

Setup notes:
- Ruling: set `git config core.fileMode false` locally — ~2,700 files differed only by mode 644→755; committing any touched file would have carried a mode change — cost if wrong: none, reversible with `git config --unset core.fileMode`.
- Pre-existing user changes NOT to commit: `.gitignore` (graft lines), `.ignore`, `brainstorm/`, `.superpowers/`.
- Local dev server (yarn dev:watch) runs from this same checkout with Homebrew Node 26 (`export PATH=/opt/homebrew/bin:$PATH`). Postgres/Redis in Docker. Test DB: `NODE_ENV=test` uses .env.test.

## Pre-flight scan

| Tasks | Shared file / interface | Finding |
|---|---|---|
| 1→2 | models, shared types | consistent |
| 1→4,5,6 | DocumentVerification fields | consistent (ownerUserId/ownerGroupId/backupGroupId, unownedAt, verifiedHash) |
| 2→4,5,6 | VerificationRules API | consistent |
| 3→4,5,6 | event names + DocumentEvent variant data {status, reasonKind?} | consistent |
| 4→5 | VerificationService.applyUnowned | defined in T4, consumed in T5 — consistent |
| 4↔6 | router mounting | T6 "mounted on the same router as Task 4" but its file list doesn't modify `plugins/verification/server/index.ts` or `api/verifications.ts` — see Ruling 1 |
| 6 | VerificationServiceItem "exported from shared/types.ts" but shared/types.ts not in T6 file list | see Ruling 1 |
| 7↔9 | PeriodSelect used in popover; T9 adds document override to VerificationPopover (not in T9 file list) | see Ruling 1 |
| 7↔8 | useVerification consumed by OutdatedNotice | consistent |
| 4↔9 | T9 modifies api/verifications.ts (adds verifications.periods) | consistent |
| 1 self | tests vs code | consistent |
| 2 self | icon/fullWidth hash test passes trivially by construction | acceptable: pins the contract |
| 3 self | consistent |
| 4 self | consistent |
| 5 self | consistent |
| 6 self | consistent |
| 7 self | client tests must live under app/ (jsdom project) — plan already places them there |
| 8 self | consistent |
| 9 self | consistent |
| 10 self | verification only |

Rulings:
- Ruling 1: Tasks may modify files the task's interfaces clearly require even when the Files list omits them (T6: plugin index/router + shared/types.ts; T9: VerificationPopover.tsx) — the interface text mandates the change — cost if wrong: none, reviewer sees the diff.

## Tasks
Task 1: dispatched (BASE 309dd022f, implementer agent a0eded6986b05158d, model sonnet)
Task 1: implementer DONE ca840cdde; reviewer dispatched (agent aed3416d11f73d534, sonnet). Note: import alias is plugins/verification/shared/types
Task 1: complete (commits 309dd02..ca840cd, review clean). ⚠️ checked: Postgres 19 supports NULLS NOT DISTINCT; plugin loader globs plugins/*/server/index only, so a dir without it is fine.
Deferred minors (T1): missing JSDoc on shared/types interfaces; `rejects.toThrow()` without message in model test; findOrBuildForDocument has no lock → concurrent first writes can hit unique(documentId) — carry to Task 4 writes; status/outdatedReasonKind not enum-validated; export placement in models/index.
Task 2: dispatched (BASE ca840cdde, implementer a3c892501fdd2f060, sonnet)
Ruling: isEligible also excludes documents in archived/deleted collections — spec excludes archived/deleted documents and archiving a collection archives its documents in Outline's model — cost if wrong: such docs lose their badge until collection restored.
Task 2: implementer DONE a4f4db8ed; reviewer dispatched (ae1d7425c367adb74, sonnet)
Task 2: complete (commits ca840cd..a4f4db8, review clean).
Deferred minors (T2): canEdit missing explicit return type; isOwner doesn't check suspendedAt on owner user (no practical effect); WritePermissions loose string[]; isActiveMember doesn't exclude deleted groups; template/deleted tests in-memory only; no archived-collection eligibility test; no negative canEdit user test.
Task 3: dispatched (BASE a4f4db8ed, implementer a145466b386d4adb2, sonnet)
Task 3: implementer DONE a96e0937a
Task 3: complete (commits a4f4db8..a96e093, review clean). ⚠️ checked: webhook payload = presentDocument + event data {status, reasonKind}; plan never adds verification fields to presentDocument, so flag text/emails stay out. Note: real webhook envelope is {event, payload:{id, model}} — test asserts payload.payload.model.id.
Deferred minors (T3): import ordering in server/types.ts; only documents.flag delivery tested.
Task 4: dispatched (BASE a96e0937a, implementer a6992ba21c1025e7d, opus — trust-critical, multi-file)
Task 4: implementer DONE 72f2e6d11.
Ruling: verifications.setPeriod for collection/workspace returns {data:{months,effective}} (no document to present); with documentId returns VerificationInfo — matches Task 9's planned verifications.periods shape — cost if wrong: client adapts one response type.
Ruling: accept new abilities appearing in every document `policies` payload and verificationAssign excluding personal-collection docs (ineligible anyway) — cost if wrong: small payload overhead.
Interface for T5: VerificationService.applyUnowned(verification, { actorId, teamId, transaction }, document?)
Task 4: reviewer dispatched (af84c59ce76348e8a, opus)
Task 4: complete (commits a96e093..72f2e6d, review clean).
Task 4: minor (deferred, FLAG FOR FINAL REVIEW — likely must-fix): verificationAssign admin branch (policies.ts) skips isTeamMutable + can(read) that core manageUsers has → admin w/o read access to a private collection can assign and the response leaks flag text/owner names.
Task 4: minor (deferred): owner A→B change keeps Verified with verifiedById=A (spec-compliant; confirm intent); presenter name lookups outside txn; schema exports lack JSDoc; test gaps (doc-membership Manage assign/claim, guest flag, personal-collection setPeriod, suspended/other-team owner); re-flag overwrites earlier reason (note for T7 copy).
Task 5: dispatched (BASE 72f2e6d11, implementer a58734143eabed0d3, sonnet)
Task 5: implementer DONE ef00fd415
Task 5: complete (commits 72f2e6d..ef00fd4, review clean). ⚠️ checked: Hook.Processor without ...config matches webhooks plugin pattern.
Task 5: minor (deferred): processor duplicates private VerificationService.emit (omits authType) — reuse; missing tests for groups.delete as owner (±backup), unowned-path events, users.suspend w/o backup; stale-event test hand-sets verifiedHash; empty default case; redundant event.name narrowing.
Task 6: dispatched (BASE ef00fd415, sonnet)
Task 6: implementer DONE_WITH_CONCERNS 8cccc7fec; correctness concern (serviceItem by:null even for flags → kms can't render 'Flagged by {name}') sent back pre-review. Accepted as-is: 404 for ineligible/other-team, users w/o email omitted, per-item queries ≤100/page, emit stays private. TDD note: RED obtained by reverting mount, not pre-implementation.
Task 6: flagger fix e9bdb2ef3
Task 6: complete (commits ef00fd4..e9bdb2e, review clean). ⚠️ checked: AuthenticationHelper.canAccess matches exact /api/namespace.method scopes, so per-route key scoping works.
Task 6: minor (deferred): expiry SQL duplicates effectivePeriodMonths and hardcodes 6 (use constant); collection/workspace period SQL untested (test name misleading); no cross-team regression tests; no "re-owned after since" unowned test; isEligible outside txn in markOutdated; N+1 per item; markOutdated(expired) allowed on never-verified docs (kms only calls from serviceExpired).
Task 7: dispatched (BASE e9bdb2ef3, sonnet)
Task 7: implementer DONE_WITH_CONCERNS 8bd136b90; sent back pre-review: can't clear Backup Owner (and confirm owner removal) in UI; T1 lint error consistent-type-imports in DocumentVerification.ts. Accepted: custom react-dom harness (no testing-library), InputSelect pickers from stores, badge hidden on shared/template views, visual check deferred to T10.
Task 7: fixes d01f1ccd6 (clear owner/backup), 6572240ed (T1 lint); reviewer dispatched (a6e03845fec6f9986, sonnet)
Task 7: review → Needs fixes (Important: Backup Owner select lacks NONE option). Fix round 1/5 dispatched to implementer (FIX_BASE 6572240ed).
Task 7: minor (deferred): AssignSection loads only first 100 users/groups (current owner may be missing) and refetches every open; badge `open` state persists across document navigation (key by document.id); handleSubmitFlag no busy guard (double submit); hardcoded hex in Pill; "Reason: ${text}" outside t(); `as` casts in tests; no badge/popover component tests.
Task 7: fix round 1 commit 919cb7953 (controller committed implementer's uncommitted files by path after re-running tests 8/8 — zsh $F word-splitting broke implementer's commit)
Task 7: fix round 1/5 (1 addressed, 0 open — backup NONE option; commits 6572240..919cb79)
Task 7: complete (commits e9bdb2e..919cb79, review clean after 1 fix round). minor (deferred): tests cover helpers, not popover wiring.
Note for dispatches: shell is zsh — `$F` holding several paths isn't word-split; write paths literally and verify with `git log --oneline -1` + `git status --short`.
Task 8: dispatched (BASE 919cb7953, sonnet)
Task 8: implementer DONE 8678d281c
Task 8: complete (commits 919cb79..8678d28, review clean). ⚠️ visual (icon colour on danger) → Task 10.
Task 8: minor (deferred): missing tests (Someone fallback, Verify click, error toast, null reason); empty flag text renders “”; role="alert" may be noisy (consider status); import order.
Task 9: dispatched (BASE 8678d281c, sonnet)
Task 9: implementer DONE_WITH_CONCERNS 4f387c398; sent back pre-review: popover 'Inherit (N)' shows override instead of inherited value. Ruling: collection period saves immediately on selection (separate from form Save) — acceptable as its own labeled setting — cost if wrong: small UX confusion.
Task 9: fix 2daec8159 (inherited period)
Task 9: complete (commits 8678d28..2daec81, review clean). ⚠️ (run signature, existing fields, 403 test) covered by tsc clean + passing tests.
Task 9: minor (deferred): PeriodSection shows override value while inherited fetch loads/fails (swallowed error); PeriodSection not observer reading documents store; usePeriodSetting fetches before permission check (wasted requests); toast after cancel, stale value on collection change; overrides outside {1,3,6,12,24} render blank select, periodFromValue("") → 0; no component/hook tests for period UI.
Ruling: Task 10 uses verify-outline isolated instance instead of migrating/restarting the dev DB/server — keeps the user's dev data untouched and is the repo's sanctioned e2e path — cost if wrong: dev instance still lacks the new tables until migrated (do at finish, with user OK). Task 10: dispatched (a048b7e56c3ae53ab, sonnet)
Task 10: DONE_WITH_CONCERNS — 1–4,7 PASS; webhook PASS (needed ALLOWED_PRIVATE_IP_ADDRESSES=127.0.0.1 in isolated run for loopback catcher — env only). 5–6 PARTIAL: badge and OutdatedNotice hold separate useVerification state; verify/flag don't change updatedAt → other consumer stale until reload. Evidence: ~/.cache/outline-verify/evidence/ovf/
Task 7 (reopened by Task 10 evidence): fix dispatched to original implementer — share VerificationInfo per documentId across hook instances (FIX_BASE 2daec8159).
Note (deferred, not in spec): changes made by another user (e.g. a viewer flags) only reach an owner's open page on reload/updatedAt change — no websocket push.
Task 7: reopened fix commit 9b17201af (shared cache via useSyncExternalStore)
Task 7 (reopened): fix re-review clean (2daec81..9b17201). minor (deferred): cache never evicted; brief stale flash on revisit; duplicate refetch per instance; in-flight refresh can overwrite newer perform result (pre-existing race).
Task 10: complete — all steps PASS after 9b17201af (evidence ~/.cache/outline-verify/evidence/ovf/ and ovf2/flow56-*/)
Final review: dispatched (a9ce3d9e84cbc1a9e, opus) over 309dd022f..9b17201af
Final review: With fixes — Critical: (1) verify callable via API key/OAuth/MCP; (2) revision restore keeps Verified. Important: (3) admin w/o read can assign; (4) service routes accept any admin credential (plan weakened spec's "admin and scoped key" — plan defect); (5) inline comments unverify; (6) markOutdated(expired) no re-check under lock; (7) teamId FKs lack CASCADE. Plus cheap extras 8–13 (see final-fix-findings.md).
Ruling: include cheap extras (claim for group, pickers >100, valid-until when unverified, no OutdatedNotice on share pages, hardcoded 6, cast) in the one fix wave — reviewer triaged them as cheap/spec gaps — cost if wrong: slightly larger diff to re-review.
Ruling: kms plan needs no change for webhook envelope — it already reads body.payload.id and dedupes on body.id (delivery id).
Final fix wave: dispatched (a5441f9c189ce7618, opus), FIX_BASE 9b17201af.
Final fix wave: DONE af56b35ab (9 commits 9b17201..af56b35), all 13 fixed per implementer; 148 tests, tsc, lint clean.
Final fix wave re-review: all 13 ADDRESSED, no new Critical/Important (9b17201..af56b35). Nits: redundant validUntil check in popover; serviceKeyOnly re-checks type. Accepted decisions: strict service scopes; 400 for cross-team owner; no hash migration (dev/test only); abilities.verify ignores auth type (UI hint only); pickers load all users/groups. Out-of-scope: effectivePeriodMonths read outside txn in markOutdated (benign race).
Final e2e re-check (ovf3, HEAD af56b35ab): A comment stays Verified PASS; B revision restore → Unverified PASS; C API-key verify → 403 PASS. Outline plan COMPLETE; workspace kept until kms plan finishes.
