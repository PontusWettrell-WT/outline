# Small Outline fork plus a separate companion service

Outline releases often, and every line we change in its code becomes a merge cost on each upgrade. We therefore change Outline itself only for data and UI that must live inside it (Document Owner, Verification Status, banner, contents, view counter, Change Request screen, graph view, Spaces). Everything that runs in the background (Verification Period timers, owner notifications, AI audits, Drift checks, PR-triggered reviews) lives in outline-kms, which talks to Outline only through its API, webhooks and MCP server.

## Considered Options

- Fork only: simplest to start, but puts schedulers, LLM calls and Slack/GitHub clients inside Outline and makes every upgrade painful.
- Companion service only: no merge cost, but cannot add owner fields, status badges or new screens.
- Upstream contributions or a paid licensed edition: neither offers ownership, verification or Self-maintained documents.
