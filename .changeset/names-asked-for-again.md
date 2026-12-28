---
"akanjs": patch
---

While a deploy goes round, a server looks for a file it does not have in names of the shared cache that it read after the request. It read them at most once a second, so a page of a version announced since the last read got a 404 for its scripts, and loaded again or stayed without them. A cache that is slow or away is left alone for a second, and the names in memory answer meanwhile.
