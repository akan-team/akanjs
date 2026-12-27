---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/native": patch
---

`opener` opens another app's link once `openUrls` in `native` names its scheme: `["https://*:*", "mailto:*", "tel:*", "sms:*"]`. Until now such a link was refused even when the list held it, and so was an ordinary link of the page to it. On iOS `canOpenUrl` answers for these schemes too. The list replaces the default, so keep `https`, `mailto:` and `tel:` in it. The build warns about a scheme that can never leave an app, such as `file:`.

`http` answers an app that lists it in `native.plugins`. An app with `background: ["transfers"]` alone does not need it: `transfers` reaches your servers by itself.

API-compatible: only the comment of `openUrls` in `native` changed.
