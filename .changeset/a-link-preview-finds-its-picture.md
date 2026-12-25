---
"akanjs": patch
"@akanjs/devkit": patch
---

An `og:image`, `og:url`, `og:video`, `og:audio`, `twitter:image` or `twitter:player` that a `.head()` writes as a path
goes out as a full address, on the host the visitor asked. Chat apps and social networks read it apart from the page,
and most of them showed no picture for `content="/og/projects.png"`, the form Akan's own docs use. An address that is
whole already stays as written.
