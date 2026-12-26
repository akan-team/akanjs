---
"@akanjs/native": patch
"akanjs": patch
---

A desktop app updates itself whatever alphabet the names of its files are written in.

The installed app unpacked a release with the system's `tar`, which changes names. On Windows it skips a file whose name
has a letter outside the PC's code page and fails, so an app with such a file, or with such a name of its own
(`내 앱`), never updated on a PC set to another language. On macOS it stores `안내.txt` and `é.txt` with their letters
taken apart, so the code signature no longer matched and the release was refused on every Mac. The app now unpacks
a release itself, and `akan publish-update` and `akan pack-update` pack it themselves.

An installed app goes on unpacking with the code it was built with, so its first update to this version is still
unpacked by the system:

- **macOS and Linux**: that first update keeps every name. Publish as usual.
- **Windows**: an app whose name alone has such letters updates as usual, since the archive's folder now has the name of
  the executable. Where a file inside has such a name, that first update still fails on a PC whose code page lacks the
  letters. Publish one release without such file names first, or let those users run the new installer once. Every
  update after it works.

`files[0].path` of a Windows release's manifest names that folder: `my-app`, where it was `내 앱`.
