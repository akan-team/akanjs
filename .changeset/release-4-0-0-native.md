---
"@akanjs/native": minor
---

`akan-native doctor` expects Bun 1.5.0, and the Linux test image installs it.

- A desktop release packed on a Mac for Linux or Windows holds the app's files alone. macOS marks every file a process writes with an extended attribute, and its `tar` stored a `._<name>` entry for each, so the archive carried a `._<App>` file beside the app folder; a Mac's own release already left them out.
