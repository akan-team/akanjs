---
"akanjs": patch
---

Pages no longer queue up behind each other when a server is busy. The process that draws pages hands them to the
serving one over a single channel, which that process reads once each time its loop comes round, and takes no more
than about 450 KB from: three page moves of 150 KB. Past that, every page waited behind all the pages before it, and
the wait only grew. Page bytes now cross compressed, at about a seventh of their size.

- A page move is compressed where it is drawn, in the encoding the browser takes, and the serving process passes it on
  as it is. That halves what one move costs it: 1.3 ms of its thread where it was 2.4.
- Under 30 moves a second, with a loop that is busy for 100 ms a round, a page's last byte left 10 s after the page was
  done, and more with every second. It now leaves after 0.09 s. At 300 ms a round it was 40 s, and is 0.5 s.
- A page still streams: its first part leaves before the last is ready, and a visitor who leaves ends the drawing.
- A page that is not found is now sent compressed on a move as well.

`AKAN_HTTP_COMPRESS=0` still sends every answer plain.
