---
"@akanjs/cli": patch
---

`openBrowser` opens a URL on Windows through `rundll32 url.dll,FileProtocolHandler` instead of `cmd /c start`, which
read `&`, `|` and `^` in the URL as shell syntax: a query string was cut at its first `&`, and an MCP server, which
chooses its own OAuth authorize URL, could run a command on the user's machine. It now opens only `http:` and `https:`
URLs, on every platform, and ignores anything else; the caller still prints the URL.
