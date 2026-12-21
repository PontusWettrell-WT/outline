# Task 3 report: Events and webhook delivery

Status: DONE. Commit a96e0937a "feat(verification): declare verification events and deliver them to webhooks".

Implemented: new DocumentEvent variant (documents.verify/unverify/outdate/flag/owner_change; documentId, collectionId, data {status, reasonKind?}) in server/types.ts (type-only import of the enums from plugins/verification/shared/types); five new cases routed to handleDocumentEvent in DeliverWebhookTask.ts; five names added to WEBHOOK_EVENTS.documents in WebhookSubscriptionForm.tsx. No other exhaustive switch needed changes (yarn tsc exit 0).

TDD: RED - `yarn test plugins/webhooks/server/tasks/DeliverWebhookTask.test.ts` -> 1 failed (expected +0 to be 1), 14 passed. GREEN after implementation -> 15 passed. yarn tsc exit 0. oxlint: only a pre-existing warning in the form file; oxfmt clean.

Files: server/types.ts, plugins/webhooks/server/tasks/DeliverWebhookTask.ts, .test.ts, plugins/webhooks/client/components/WebhookSubscriptionForm.tsx.

Self-review: payload excludes flag text/emails (event data only has status/reasonKind). Concerns: none.
