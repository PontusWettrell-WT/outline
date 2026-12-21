# Outline KMS

Extensions to a self-hosted Outline wiki that keep documentation current, clearly owned and free of contradictions, with updates that take as little effort as possible.

## Language

### Ownership

**Document Owner**:
The single person or team accountable for a document's accuracy. When a team owns a document, every member counts as the owner. Ownership is a responsibility, not a permission: it grants no access beyond what Outline's memberships already give.
_Avoid_: Owner role, author, maintainer

**Backup Owner**:
An optional group that can verify a document on the Document Owner's behalf, and that inherits ownership when the owning person leaves. Its members' edits count as edits by someone other than the owner.
_Avoid_: Co-owner, deputy

**Unowned Document**:
A document with no Document Owner. It can never be Verified.
_Avoid_: Orphan

### Trust

**Verification Status**:
The system-controlled trust state of a document: Verified, Unverified or Outdated. People cannot set it freely like a tag.
_Avoid_: Tag, label, badge

**Verified**:
A Document Owner or Backup Owner has confirmed the document is accurate, and nothing has lowered its trust since. Only a person can make a document Verified.
_Avoid_: Approved, certified

**Unverified**:
The document has changed since it was last verified, or has never been verified. Nothing suggests it is wrong.
_Avoid_: Pending, draft

**Outdated**:
There is reason to believe the document is wrong: its verification period ran out, Drift was detected, or someone flagged it.
_Avoid_: Stale, expired, deprecated

**Verification Period**:
How long a verification stays valid before the document becomes Outdated. Set for the whole workspace, a Collection or a single document, with the most specific one winning.
_Avoid_: Expiry, TTL

### Maintenance

**Maintenance Mode**:
How much help a document gets when Drift or a contradiction is found: Manual means its owner is told, Self-maintained means its owner is told and a Change Request is drafted. It sits next to the Verification Status and never replaces it.
_Avoid_: Status, tag

**Self-maintained**:
The Maintenance Mode in which the Maintenance Agent re-checks a document against its Linked Sources on a Cadence.
_Avoid_: Auto-updated, self-healing

**Cadence**:
How often a Self-maintained document is re-checked, for example weekly or monthly.
_Avoid_: Schedule, interval

**Maintenance Agent**:
The automated checker that detects Drift and drafts Change Requests. It can lower a document's trust but never raise it.
_Avoid_: Bot, AI, assistant

**Linked Source**:
An external place (a Slack channel, GitHub repo, Linear project, Google Drive folder) whose recent activity a document is checked against. Usually attached to a Collection and inherited by its documents, which can add or remove sources.
_Avoid_: Integration, connection

**Knowledge Base Audit**:
A scan that runs at a preset interval across all documents and their Linked Sources, looking for contradictions between them. Unlike a Self-maintained check, it is not about one document. It never reads private channels or direct messages.
_Avoid_: Audit report, scan, health check

**Drift**:
A mismatch between what a document claims and what its Linked Sources currently show.
_Avoid_: Inconsistency, staleness

**Change Request**:
A proposed edit to a document, written by a person or by the Maintenance Agent, that is applied only when the Document Owner accepts it. Accepting one keeps the document Verified.
_Avoid_: Proposed Update, suggestion, pull request

**Style Guide**:
The Outline document holding the shared glossary and writing rules that documents are checked against for clarity and consistent terms. It is owned and verified like any other document. Style findings become Change Requests, but never count as Drift and never lower a document's Verification Status.
_Avoid_: Writing rules, terminology list

**Needs Rebase**:
The state of a Change Request whose targeted part of the document has changed since it was written. The agent re-drafts its own; a person's goes back to its author.
_Avoid_: Conflict, stale

### Structure

**Space**:
A named grouping of Collections in the sidebar. A Collection belongs to at most one Space, and a Space has no permissions of its own.
_Avoid_: Workspace (in Outline that means the whole wiki), section, area
