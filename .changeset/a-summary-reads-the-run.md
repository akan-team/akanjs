---
"akanjs": patch
"use-agentic": patch
"@akanjs/devkit": patch
---

A long `agentService.loop` run is summarized from what it read, not from the first 400 characters of each tool result.

With `compact` set, the text a summary is written from was at most 12,000 characters, whatever `at` said. It is now up to a quarter of `at`, shared over the results, and a result that is cut says so with its length. The summary is asked for under fixed headings: request, constraints, facts, done, errors and remaining. A summary's own model call grows with it, to about a quarter of `at` in input tokens for English text, and up to `at` for text such as Korean, where a character is about a token. The chat in a page is summarized from as much as before.

A CSR app that shows no chat no longer carries the chat's session and the code that writes a summary. A web page with a chat loads the code that writes a summary once, not twice.
