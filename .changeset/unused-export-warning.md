---
"@akanjs/devkit": patch
---

feat(devkit): `akan quality scan` warns about an unused export in an app's `common/` or `srvkit/`

`akan.global.unused-export` names an export of an app's `common/` or `srvkit/` that no other file of the same app
references, tests included. An app's facets are imported only by that app, so a copy of the same name that another
app uses no longer hides one left behind after a file was copied between apps. A caller in the same file still keeps
an export from the warning.

Upgrade: no step is needed. The rule only warns.
