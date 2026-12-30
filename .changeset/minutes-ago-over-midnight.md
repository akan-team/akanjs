---
"akanjs": patch
---

`RecentTime` with `relative="auto"`, `relative="always"` or a function counts seconds and minutes over midnight too. At 00:02 a time three minutes earlier read "yesterday" or "1 day ago", since it was of another day. From an hour on, the label names the day as before. The default wording was right.
