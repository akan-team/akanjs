---
"akanjs": patch
"@akanjs/devkit": patch
---

An MCP answer fits the schema published with its tool when a row holds a value its enum has lost since. A client that checks answers could refuse such a one, for a list all its rows.

The `outputSchema` of a tool listed an enum's values as the only ones allowed. It now gives the enum's type and names today's values in the description, as it already left out a field's length and range. What a tool takes is as strict as before: `inputSchema` still lists the values.

API-compatible: no declaration changed.
