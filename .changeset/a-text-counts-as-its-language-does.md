---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A dictionary text can follow a number. `{count, plural, one {# item} other {# items}}` shows the form the text's language
uses for that number, with as many forms as it has: two in English, four in Russian, six in Arabic. `=0 {none}` matches
one number, `other` is required, and `#` is the count. `{price, number}` writes 1234.5 as `1,234.5` or `1 234,5`. It works
wherever a text does: `l()`, `l.rich()`, a toast, a server's `translate`, and the answer to an MCP client. A text that
fell back to another language counts as that language does. `{name}` is what it was, and what cannot be read is shown as
written.

The English texts of the framework, `libs/util` and `libs/shared` that name a number use it, so one of something no
longer reads "Select at least 1 item(s)" or "try again in 1 seconds". The same texts write 1200 as `1,200`.

`akan sync` warns of a placeholder that one language of a text has and another lacks, and of one it cannot read.

API-compatible: `interpolateTranslation` takes the language as a third, optional argument.
