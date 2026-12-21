# Task 1 report: Data model

Status: DONE. Commit ca840cdde "feat(verification): add document verification and period models".

Implemented: migration (both tables, FKs, indexes, NULLS NOT DISTINCT unique index, down), DocumentVerification and VerificationPeriod models (BeforeSave validation), findOrBuildForDocument, isOwned, shared types, plugin.json, models/index exports, buildDocumentVerification factory.

TDD: RED - `yarn test server/models/DocumentVerification.test.ts` failed (module not found, models did not exist). GREEN - same command: 1 file, 4 tests passed (adds a test for periodMonths 25 rejected). Migration up/down/up verified on the test DB. `yarn tsc` clean; lint-staged (oxfmt/oxlint) passed on commit.

Notes: plugin alias is `plugins/verification/...` (not @plugins). Only owned files committed.
