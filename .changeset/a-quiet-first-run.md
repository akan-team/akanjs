---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A new workspace starts and tests without warnings. The sample's task endpoints now carry the descriptions an MCP agent
reads, and a server on your own machine no longer warns that MCP has no authorization server, which only a deployed one
needs. A deployed server still logs that as an error.
