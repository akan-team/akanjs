---
"akanjs": patch
---

A tab left open over a release showed the wrong rows. It draws the next page with the new release's files, so lists of
two releases can stand on one screen, and what they shared to agree on whose rows a slice holds could be read by one of
them only: when a list left, the one that stayed threw `Cannot read private member` and kept the rows of the list that
was gone. Lists of any two releases now agree, also beside one of a release from before this change.
