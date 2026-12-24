---
"akanjs": patch
"@akanjs/devkit": patch
---

A page's `.head()` reads its texts from the first request on. A server that had drawn no page yet resolved the head
before its dictionaries were in place, so `l("post.title")` came out as `post.title` in the `<title>` and the `og:` tags,
and a page kept in the route cache went on with that title. A link preview taken after a deploy showed the key.
