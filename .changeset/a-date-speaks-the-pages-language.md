---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

Dates are written in the page's language, whichever language of `i18n.locales` that is. Only English and Korean worked:
a page in Japanese showed English dates, or Korean ones after a visit to a Korean page. And what a server drew was in
English on every page.

- `dayjs` from `akanjs/base` knows the languages your `akan.config.ts` lists, `zhChs` and `zhCht` included, in every
  bundle: server, pages, browser, CSR and native. An app ships no language it does not list, so one in English alone no
  longer ships the Korean one.
- A server component, and the server's HTML of a client component, follow the page's own request. Two pages in different
  languages may render at once, and `dayjs.locale(name)` in one of them changes that page alone. Code that reads the
  English text of a server-rendered date, `format("dddd") === "Friday"`, now needs `.locale("en")` there.
- For a language dayjs does not have, `akan build` and `akan start` say so and the dates are in English.

`RecentTime` shows the visitor's time. It hydrates over the server's text, which is in the server's time zone, without an
error, then shows its own, and "3 minutes ago" goes on counting. A `relative` function given by a server component still
runs once, on the server, so that label stays as it was drawn. Every other date is still formatted in the zone of the
machine that draws it: set `TZ` on the server where that has to be your visitors'.

API-compatible: `AkanRequestStore` gains the optional `dateLocale`, and `RecentTime` takes what it took.
