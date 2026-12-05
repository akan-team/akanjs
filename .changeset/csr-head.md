---
"akanjs": minor
---

feat(akanjs): an app names the head of its CSR document

A server with SSR off (`AKAN_SSR=false AKAN_CSR=true`) answered every page path with the same built document, so a
shared link previewed with the app's name and a crawler could not be told `noindex`. `option.setCsrHead(fn)` now
runs for each page request and names the document's `title`, `meta` tags and `canonical` link, written into the
built document as text with no render. Returning a `Response` answers the request instead, such as a 404 for a page
taken down.

```ts
option.setCsrHead(async (req) => {
  const quote = await quoteOf(new URL(req.url));
  if (!quote) return new Response("Not Found", { status: 404 });
  return { title: quote.title, meta: { robots: "noindex", "og:title": quote.title } };
});
```

A hook that throws is logged and the built document goes out. An Open Graph name (`og:*`) is written as `property`,
any other as `name`. The hook does not run for the document a server with SSR on serves at `?csr=true`.

Upgrade: no step is needed.
