---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A library installed by a CLI before 4.0.1 shows as behind in `akan library-status`, and a type error `akan verify` finds
in a library of an older release names `akan update-library` as the way out.

`akan sync` writes the root's package versions into a library's `package.json`. That no longer makes the library
`drifted`, and `akan install-library` no longer refuses it as edited.

`akan verify` reports only errors in a library nobody edited since it was installed. After an update it listed every
comment the release had added.

`akan update-library` names the packages the release no longer lists, and gives the `bun add` command for those where the
root has an older version.
