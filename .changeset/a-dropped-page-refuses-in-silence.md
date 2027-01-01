---
"akanjs": patch
---

In an app a list or stream that was refused while its page was already being left no longer counts as an uncaught error of the page. It happened now and then when the page was drawn and dropped before anything waited for the read, such as for a person whose access had just ended. A page that stays shows the refusal as before.
