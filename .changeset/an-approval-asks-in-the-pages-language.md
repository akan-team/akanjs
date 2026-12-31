---
"akanjs": patch
"use-agentic": patch
---

The in-page assistant asks for an approval in the page's language. A tool that asks before it runs (`confirm: true`, or a name that starts with a write) showed "Run postponeRepair?" in English on a Korean page, and so did the question after the agent had read the page, while the buttons under it were Korean. The words are in the base dictionary now, and a question a tool's own `confirm` gives is shown as it is. The approval drawn inside an MCP App follows the page too.

A tool's own `confirm` that gives no words, an empty string, asks this plain question. It ran the tool without asking; only `false` does that.

API-compatible: the options of a session gain the optional `askText`, and one that leaves it out asks as before.
