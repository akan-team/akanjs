---
"akanjs": patch
"@akanjs/devkit": patch
"@akanjs/native": patch
---

A native or desktop app's page names its own language. The CSR shell a build writes said `<html lang="en">` whatever `i18n.defaultLocale` was, and the CSR router never changed it, so code that reads `document.documentElement.lang` picked English on every page. The shell now carries the app's default locale, and the router sets `<html lang>` to the page's locale at boot and on each turn to another locale, before the page's own effects run.

The server env files a fresh clone gets (they are gitignored, so Akan writes defaults for the missing ones) and the ones a new app scaffolds now spread `libEnv` in every environment, as `env.server.testing.ts` already did. An app whose `ModulesOptions` requires a key its libs set failed its typecheck on `env.server.{debug,develop,local,main}.ts` until someone filled them in.

On Windows, `akan build-desktop` with the last build of the app still running stops with `<folder> could not be emptied (EPERM): a file in it is in use, most likely by the app built there last. Quit <app>.exe and build again.` instead of a bare EPERM stack, and it stops before compiling the native library rather than after.
