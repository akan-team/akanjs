---
"akanjs": patch
---

A visitor is given the app's language of their script and region. With `locales: ["en", "zhChs", "zhCht"]`, everybody who reads Chinese was sent to the English pages on a first visit, and with `zh-Hans` and `zh-Hant` a reader in Taiwan got the simplified one. An installed app listed with `pt-BR` or `zh-CN` started in the default language on a phone set to just that, and a view in an MCP client did the same. Now `zh-TW` finds `zhCht`, `zh-Hant` or `zh-TW`, whichever the app lists, a phone in Brazilian Portuguese finds `pt-BR`, and Norwegian is found as `no` and as `nb`. Another region of the language is still taken over none.

The `hreflang` links and the sitemap name `zhChs` and `zhCht` as `zh-Hans` and `zh-Hant`, which search engines know.

API-compatible: one new name, for the framework's own use.
