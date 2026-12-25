---
"akanjs": patch
---

The `sitemap.xml` and `robots.txt` of an app that ships none of its own agree with each other and with the pages:

- The sitemap lists the static pages a signed-out visitor can open. It named every one: those behind a guard, those
  whose head says `noindex`, and the admin pages `robots.txt` closes. Each page's own guards and head are asked, as for
  a visitor with no session, and the answer is kept for an hour.
- Each address in it names the page in the app's other languages.
- `robots.txt` names the sitemap, and closes `/admin`, `/manager` and `/private` under every locale. They were closed
  without a locale only, where the default `localePrefix` serves no page. It closes them by that name alone: `/managers`
  stays open.
- `robots.txt` lets a crawler read what a page is drawn with (`/_akan/client`, `/_akan/styles`, `/_akan/fonts`,
  `/_akan/dict` and `/_akan/image`). It closed all of `/_akan`, so a search engine drew pages without style and could
  show none of their optimized images.

An app with its own `public/robots.txt`, `public/sitemap.xml` or endpoint at one of those paths keeps it.

API-compatible: `createSitemapXml` also takes entries with `alternates`, and `RouteHead` has one more static method,
`isNoindex`.
