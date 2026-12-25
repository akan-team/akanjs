---
"akanjs": patch
---

What a page says of itself in its `<head>` is true of that page:

- `hreflang="x-default"` names the page at its address without a locale (`/about` beside `/en/about` and `/ko/about`).
  It named the site's front page on every page, which tells a search engine that the front page stands in for each of
  them in every other language.
- A page whose own `.head()` holds an `hrefLang` link lists only what it wrote; the app's locales used to be added
  beside it. A page that is not found lists no translations.
- A page whose heads name no title, only a `robots` meta for one, has the app's name as its title. It had none.

API-compatible: `RouteHead` has two more static methods, `namesAlternates` and `lacksTitle`.
