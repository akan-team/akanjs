---
"@akanjs/native": patch
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A native plugin can bring Android libraries that Akan does not pin itself. Name them under `android.maven` in its `native-plugin.json`, each with one exact version, and run `akan lock-native <app>`. The command finds what they need in turn and writes every file with its SHA-256 into `apps/<app>/native/native.lock.json`, which you commit. It prints new permissions, components that other apps can call, features a phone must have, licences, hosts and the libraries that are now newer than Akan's own. `mavenRepositories` names a vendor's repository and the groups that are looked for only there. A coordinate is checked before it names a file, also one that a library's own description states.

A build reads the lock and never resolves by itself: it stops and names the command when the plugins and the lock differ. `akan lock-native <app> --check` says the same in CI. Apps with only the libraries of `push` and `iap` need no lock. ML Kit's document scanner now also builds without `push` and beside `iap`.
