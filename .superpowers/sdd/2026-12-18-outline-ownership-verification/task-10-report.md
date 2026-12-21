# Task 10 report: end-to-end check (isolated verify-outline run "ovf")

Evidence dir: ~/.cache/outline-verify/evidence/ovf/ (E below). Source snapshot: E/source.txt. Run torn down with `down`; evidence kept.

## Setup notes
- Dev DB/server (3000/3001, 5432/6379) untouched. Brief's Step 1 skipped per controller ruling.
- Playwright-core and Chromium were not installed; installed playwright-core in the scratchpad and used /Applications/Google Chrome.app via OUTLINE_VERIFY_PLAYWRIGHT and OUTLINE_VERIFY_CHROME.
- Users: admin Vera (setup journey), editor Eddie, viewer Vicky (invited via users.invite). No SMTP, so session JWTs for Eddie and Vicky were minted from their jwtSecret (read via the read-only psql helper, decrypted with the run's SECRET_KEY) and set as the accessToken cookie in separate browser contexts. Collection "Proof" set to read_write.
- Drive journeys (copies in E): flow.mjs (steps 1-6), icon.mjs (step 7).

## Steps
Main run: E/flow-2026-12-18T14-24-18-782Z/ (result.json, trace.zip, console.log, network.log). Earlier failed attempts in flow-...14-21-49 and flow-...14-23-09 (first-run discovery; same bug).

1. Claim as editor: PASS. Badge showed "Owner: Eddie Editor". DB: unverified, owner set. Screenshot 01-1-claimed.png.
2. Verify, badge green: PASS. "Verified" immediately, DB verified with hash. 02-2-verified.png.
3. Edit body, badge Unverified: PASS. Badge went Unverified 4.9 s after typing. DB status unverified, hash kept. 03-3-unverified-after-edit.png.
4. Verify again: PASS. 04-4-verified-again.png.
5. Viewer flags with reason, red banner: PARTIAL. API and DB correct (status outdated, kind flag, reason text; viewer badge turns Outdated at once). The red banner with the reason does NOT appear until the page is reloaded; after reload it shows `This document may be wrong. Vicky Viewer flagged it: "The pricing section is out of date"`. Screenshots: 06-5-viewer-before-reload-no-banner.png (FAIL state), 07-5-viewer-banner-after-reload.png (banner), 08-5b-owner-sees-banner.png (owner after reload).
6. Owner Verify, banner disappears: PASS in outcome, with the same live-update defect. Clicking Verify in the banner removes the banner at once, but the badge stays "Outdated" until reload (result.json s6_live: "banner gone live: true; badge text live: Outdated"). After reload: badge Verified, no banner, DB verified. 09-6-after-banner-verify-no-reload.png, 10-6-after-reload.png.
7. Icon-only change stays Verified: PASS. Icon set through the real icon picker (E/icon-2026-12-18T14-25-57-791Z/). DB before and after: status verified, identical verifiedHash, icon went null to academicCap, updatedAt changed. Badge Verified after 7 s wait and after reload. 03-3-icon-set-still-verified.png, 04-4-after-reload.png.

Webhook (documents.flag): PASS (after one environment fix).
- Subscription created via webhookSubscriptions.create (events ["documents.flag"], url http://127.0.0.1:18099/hook), local catcher E/webhook/catcher.mjs.
- First attempt failed on the environment, not the product: the worker refused the loopback target ("private IP address ... add to ALLOWED_PRIVATE_IP_ADDRESSES"). DeliverWebhookTask did run for documents.flag, so event wiring and the delivery case work. DB webhook_deliveries row 1: failed.
- I restarted only the isolated server with ALLOWED_PRIVATE_IP_ADDRESSES=127.0.0.1, created a new document, claimed and verified it as Eddie, flagged it as Vicky. Exactly 1 delivery: E/webhook/deliveries.jsonl (1 line), POST /hook, body event "documents.flag", webhookSubscriptionId matches, payload model is the document. DB row 2: success 200. The documents.outdate event also fired but was correctly not delivered (not subscribed).
- Files: E/webhook/subscription-create.json, flag-response.json, deliveries.jsonl.

Other DB evidence: E/db-final-verification-state.txt, E/db-verification-events.txt. Server log: E/server.log.

## Diagnosis of the FAIL/PARTIAL (steps 5 and 6): UI not updating, API and DB correct
Cause is in app/components/Verification/useVerification.ts. Each caller keeps its own `useState` copy of the info. The badge/popover (`perform("flag"|"verify")`) updates only its own copy. `OutdatedNotice` (rendered from app/scenes/Document/components/Notices.tsx) is a separate hook instance. It refetches only on first load or when document.updatedAt changes (2 s delay). Flag and verify do not change document.updatedAt, so:
- after a flag, the banner never appears in the flagger's open tab (badge does);
- after Verify from the banner, the banner updates but the badge stays Outdated; after Verify from the badge popover while the banner is showing, the banner would stay (inferred from the same code, not driven).
Fix suggestion (not applied, no product code changes): share one info state per document (a MobX store or a context/module-level cache keyed by documentId), or have `perform` trigger a refresh in all hook instances (e.g. a shared event/emitter, or move state into a store). Other users' open tabs also do not update live (no websocket event handling for documents.flag/verify seen in the UI); the brief does not require it.

## Status
DONE_WITH_CONCERNS. Server-side logic, processor, badge, hash-based edit detection, icon-only stability and webhooks all work end to end. The banner and badge go out of sync until reload (step 5 and 6 live updates).

## Re-run of steps 5 and 6 after fix 9b17201af (fresh run "ovf2")
Evidence: /Users/pontuswettrell/.cache/outline-verify/evidence/ovf2/flow56-2026-12-18T14-29-23-356Z/ (01-5-viewer-banner-no-reload.png, 02-6a-owner-sees-banner.png, 03-6-owner-after-verify-no-reload.png, result.json, trace.zip); journey /Users/pontuswettrell/.cache/outline-verify/evidence/ovf2/flow56.mjs. Run torn down, evidence kept.
- Step 5: PASS. Viewer flagged via the popover; the red banner with the reason appeared without a reload. DB: outdated|flag|The pricing section is out of date.
- Step 6: PASS. Owner clicked Verify on the banner; banner disappeared and badge showed Verified, both without reload. DB: verified.
Final status: DONE (concern resolved).

## Final fix wave check (HEAD af56b35ab, fresh run "ovf3")
Evidence: /Users/pontuswettrell/.cache/outline-verify/evidence/ovf3/ (run torn down, evidence kept; journeys A.mjs, B.mjs; C/api-key-verify.txt).
- A: PASS. Owner-verified doc; inline comment added on selected text via the toolbar and posted, then resolved ("Mark as resolved"). DB: status verified, comments total 1, resolved 1. Badge Verified after the 2 s refetch and after reload. Screenshots and result.json in /Users/pontuswettrell/.cache/outline-verify/evidence/ovf3/A-2026-12-18T14-53-38-517Z/ (05 posted, 06 resolved, 07 after reload). Earlier A-* dirs are discovery attempts (toolbar click misses).
- B: PASS. Original body verified, edited via the UI (badge Unverified), verified again, then the earlier revision (content "Original body text") restored from History. Badge Unverified at once, DB unverified, body restored, still Unverified after reload. /Users/pontuswettrell/.cache/outline-verify/evidence/ovf3/B-2026-12-18T14-56-10-682Z/ (03 verified edited, 05 earlier revision, 07 after restore, 08 after reload). Note: the revisions table count read 1 although History listed an "edited" revision; the restore used that listed revision.
- C: PASS. verifications.verify with the owner's API key returned HTTP 403 {"error":"authorization_error","message":"Invalid authentication type"}; DB status stayed unverified; verifications.info with the same key returned 200. /Users/pontuswettrell/.cache/outline-verify/evidence/ovf3/C/api-key-verify.txt.
