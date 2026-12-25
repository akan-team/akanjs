---
"akanjs": patch
---

On Postgres, two kinds of query no longer read every match, or a whole table, for rows that an index gives at once. An update of the newest row that matches a filter, as a queue takes its next job, went through every match: 273 ms for one of 132,000 waiting rows, now 0.6 ms. And the first pages of a list whose condition has no index now look along the sort first: a list of everything that is not done took 100 ms or more at a million rows and now takes one. So do those of rows that lack a field, that have one, or that hold an element of a list, where an index gives the matches but not their order. Where few rows match, such a page takes about half a millisecond longer. The rows and their order are the same.
