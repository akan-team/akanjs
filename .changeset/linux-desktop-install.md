---
"@akanjs/native": patch
---

A Linux desktop app installed from the `.tar.gz` behaves as an installed program should (#983). `install.sh` no longer
leaves an icon cache, which hid the icons other programs installed later. The app menu shows a release's new icon
without signing out, and an app without deep links has its menu entry's name and icon brought up to date too. An app
with deep links in a folder whose name holds `$`, `"`, `\` or `` ` `` keeps a menu entry the desktop can open after its
first start. `uninstall.sh` closes a running copy first, so none of its data is written again.
