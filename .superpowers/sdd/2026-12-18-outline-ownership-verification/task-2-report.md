# Task 2 report
Implemented VerificationRules (contentHash, isEligible, effectivePeriodMonths, validUntil, isOwner, canVerify, canEdit) in plugins/verification/server/VerificationRules.ts with 19 tests in VerificationRules.test.ts.
RED: yarn test ... failed, "Cannot find module './VerificationRules'". GREEN: 19/19 pass. yarn tsc and oxlint clean.
Notes: isEligible also rejects archived/deleted collections. Active member = not suspended user (GroupUser row). Template test sets template=true on a loaded Document since buildTemplate returns a separate Template model.
