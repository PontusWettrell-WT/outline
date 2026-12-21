# Knowledge Base Audits never read private channels or direct messages

Audits start with Slack channels attached as Linked Sources and may later widen to all public channels, but they never read private channels or direct messages. Findings from private conversations would surface in wiki reports and Change Requests that a wider audience can read, which is a privacy problem and likely a GDPR one. Accepting this means some real contradictions will go undetected. Do not widen the Slack app's scopes to private history without revisiting this decision.
