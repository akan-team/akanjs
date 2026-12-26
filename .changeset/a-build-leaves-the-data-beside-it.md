---
"@akanjs/devkit": patch
"@akanjs/cli": patch
"akanjs": patch
"create-akan-workspace": patch
---

`akan build` leaves the data of a server started in the build folder. `cd dist/apps/<app> && bun main.js`, the `start`
script of a workspace made with npm alone, writes its database to `sqlite` and uploads to `local` there, and the next
build deleted both without a word. It now leaves `sqlite`, `local` and `data`, and says so. A desktop app's server carries
none of them, as the image already did not. A script that counted on a build to empty the database deletes
`dist/apps/<app>/sqlite` itself.

A second `akan start` of an app that already runs leaves the running server's files alone. It said "nothing was started"
after it had emptied the build folder of that server, which then answered 500 or lost its scripts until a restart.

`akan install-library shared` in a workspace without `util` names the library that is missing. Without an Android SDK,
`akan build-android` says what to install instead of naming a command that does not exist. A built app that publishes
guarded MCP tools and has no sign-in for them starts with a warning instead of an error.
