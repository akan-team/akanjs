---
"akanjs": patch
---

Somebody who reads on in a chat while its older messages load is no longer thrown back. `InfiniteScroll` with `reverse` noted where the list stood as the load began, and set it there once the messages had come. Whoever had scrolled 300 pixels further down by then was put back by those 300 pixels, and whoever had gone to the newest message in the meantime landed in the middle of the chat. A message that somebody else wrote during the load moved the text by its height, and so did the spinner above the messages, each time it came and went. A chat whose first messages did not yet fill its box was not held in place at all.

Now the text in sight stays where it is, and moves by what the person scrolls and by nothing else. That holds for messages in groups under a heading of their day, for a page that scrolls as a whole, and for a load that fails. At the very top, where the spinner has to be seen, it still pushes the messages down by its height as it appears.

`InfiniteScroll` also goes on loading where its rows are drawn by a component inside it, such as `Load.Units`, and a load did not fill the box. It asked once then, and nobody could scroll to ask for more.
