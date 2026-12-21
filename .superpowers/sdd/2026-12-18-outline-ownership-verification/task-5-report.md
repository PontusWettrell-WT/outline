# Task 5 report
Implemented VerificationProcessor (documents.update/title_change, users.suspend/delete, groups.delete), registered via Hook.Processor.
- Edits: loads doc, locks via VerificationService.lockForDocument, re-reads under lock, compares contentHash to verifiedHash; verified->unverified plus documents.unverify Event in the transaction.
- Owner left: backup group becomes owner (status kept, owner_change event), else applyUnowned. Group delete: owned rows same (a deleted group that is also the backup is ignored as backup), backup-only rows get backupGroupId cleared.
- TDD: RED = test run with processor missing (Cannot find module); GREEN = 9/9 pass. Whole plugins/verification suite passes; yarn tsc and oxlint clean.
- Files: plugins/verification/server/processors/VerificationProcessor.ts(+.test.ts), plugins/verification/server/index.ts.
- Concerns: service emit() is private, so the processor has a small local emit helper duplicating Event.create. Clearing backupGroupId on a backup-only row emits no event (spec silent).
