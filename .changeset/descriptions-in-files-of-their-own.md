---
"akanjs": patch
"@akanjs/devkit": patch
---

An installed app reads less as it starts. The file with a language's texts held every `.desc` of the app's models, enums and sorts, which few screens show. They now lie in small files of their own beside it, and a page that can show one waits for the file it needs, so that it is drawn with the text at once. The others are read two seconds later, once the first page has had its time. The files are part of the app and of its web updates: nothing is asked of a server. In an app of 150 modules the file read at each start went from 709 to 499 KB in English and from 823 to 578 KB in Korean.

The build finds the `.desc` keys in the code of a page. One that only comes together while the app runs, such as a key a server sent, is empty for a moment if it is shown before its file is in, as on a page the server draws.

API-compatible: one new name, for the framework's own use.
