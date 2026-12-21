# Task 8 report
Implemented OutdatedNotice (red banner via styled DeprecationNotice, danger background, role=alert wrapper), mounted in Notices.tsx inside ErrorBoundary. Renders only when info.eligible and status outdated; copy verbatim for flag/expired/drift; Verify button when abilities.verify; errors toast.
TDD: RED = test file failed "Failed to resolve import ./OutdatedNotice". GREEN = 6/6 pass (`yarn test app/components/Verification/OutdatedNotice.test.tsx`). yarn tsc clean; oxlint clean on new files (Notices.tsx has pre-existing Date purity warnings).
Tests mock useVerification, i18n t and Button (Button needs ActionContext). Concerns: flag with missing flagger falls back to "Someone"; unknown reason falls back to "This document may be wrong."; no visual check in browser.
