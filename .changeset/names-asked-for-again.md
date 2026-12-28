---
"akanjs": patch
---

While a deploy goes round, a server looks for a file it does not have in names of the shared cache that it read after the request. It read them at most once a second, so a page of a version announced since the last read got a 404 for its scripts, and loaded again or stayed without them. The names in memory still answer for a second after the cache was slow or away, and for a moment while somebody asks for more than four files a second that nobody has.
