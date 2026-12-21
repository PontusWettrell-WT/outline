# The Maintenance Agent can lower trust but never verify

A Self-maintained check that finds no Drift does not make a document Verified; only a Document Owner, a member of the owning team or a Backup Owner can. The agent may only flag Drift, set a document to Outdated and draft Change Requests. If the agent could verify, "Verified" would stop meaning that a person actually checked the document, and readers could no longer rely on it. Do not add "auto-verify when no Drift is found" without revisiting this decision.
