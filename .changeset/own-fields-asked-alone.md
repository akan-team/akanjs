---
"akanjs": patch
---

A live list asks for the fields that are the reader's own alone, and no longer reads all its rows again for them.

A `resolveField` that takes `.with(…)`, such as an unread count, is another for each reader, so a page that is told of a changed row has to ask for its own value. Since 4.0.9 it read its whole list again for that, up to five seconds later and later still in a room of a hundred or more: a room of fifty in which somebody writes every second cost the server some ten times what it did in 4.0.8. Now the page asks for these fields of the rows it was told of and for nothing else, once for all that came in the meantime, within about two seconds, and later in a room of more than a thousand. What a row shows until then stays as it was: its own last value where the page has one, and for a row that has just come what the field answers to nobody.

It is the list's own request, so the guards and the arguments of the slice hold for it, and a row that has left the list is not answered. Where the slice has a `rateLimit`, these requests are counted apart, in a budget of the same size and window: many pages behind one address refuse nobody the list by them, and a page that is refused one waits as long as the server says, then asks once for all it was told of meanwhile, and for ten minutes no oftener than it read the whole list. The whole list is still read where more than fifty rows changed in the meantime, where the account changed, where the connection was away, where the request fails, and where a page of this version meets a server of an older one.

API-compatible: no endpoint and no argument of one was added, a page of an older version is answered as before, and the only declarations that changed are two inner functions of `akanjs/signal`, each of which takes one optional setting more.
