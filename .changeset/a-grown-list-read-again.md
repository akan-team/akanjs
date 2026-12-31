---
"akanjs": patch
---

Somebody who reads older messages keeps their place when the line comes back. A live list that had loaded more rows was read again with as many rows as it had, so each message missed meanwhile pushed the oldest one out: after 10 missed messages the text in a chat stood 10 messages further on. The rows that were pushed out are now read too, and both answers are shown at once. Where about 500 messages or more were missed, the list still ends where it did, and `loadMoreOf` brings the older ones.
