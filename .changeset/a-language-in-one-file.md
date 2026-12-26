---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

An app can add a language without touching the framework or a library. List it in `i18n.locales` and put its texts in
`lib/__locale/<lang>.json`, by dotted key: `{ "base.cancel": "キャンセル", "task.title": "タイトル" }`. The file comes last, so it
also rewords a text of the framework or of a library in a language they have. A text the file lacks is shown in the
default language. An app whose default language is neither English nor Korean shows another language's text rather than the
key, with a file or without one. The default 404 and error pages have no key and stay in English or Korean: show your own
with `.notFound()` and `.error()` of the root layout.

`akan sync` refuses a file for a language `i18n.locales` does not list, a key no dictionary has (and names the nearest
one), and a `{value}` the text is not given. A dev server takes a saved file up like a dictionary.

`akan locale-status <app>` counts the texts each language has. `akan export-locale <app> --lang <lang>` prints the ones
it lacks as JSON, in the words shown instead; `--screens` leaves out what describes the API. Send it to a file beside the
language's own, which a shell would empty first. `akan sync` warns of a language that lacks texts, with the same count. The
server no longer lists the dictionaries that do not declare a language at each start.

Fourteen texts of the framework's fields and of `libs/util` and `libs/shared`, such as "New Tag" and "Copied", moved from
their components into the dictionaries, where another language reaches them. They read as before in English and Korean.

API-compatible: `makeTrans` takes the app's texts as an option, `DictionaryLookup.find` says which language a text is
in, `DictionaryTree.coverage` counts texts by language, and `AppInfo` carries the files.
