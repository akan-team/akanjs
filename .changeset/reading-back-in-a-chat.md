---
"akanjs": patch
---

Somebody who reads older messages in a chat keeps their place while new ones come. A live list with a page size, shown by `Load.Units` inside `<InfiniteScroll reverse>`, gave up its oldest row for each new one until older rows had been loaded for the first time, so the text moved up by one message each time in Safari, and in every browser the message being read was gone after a page of new ones. The list now keeps its oldest rows from the moment the person scrolls up. Where the end of the list stays in sight it still holds one page.
