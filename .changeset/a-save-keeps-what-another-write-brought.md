---
"akanjs": patch
---

A save no longer takes back what another write put into a value object, a list of them or a `Map` of them while the save
was under way, where the save itself changed nothing there. A row that lacks a field its value object has by now, as one
from before that field was declared, is read with the default, and the next save writes it out: that replaced the whole
object, list or `Map`, also when another write had changed it since the read. The default is written now only where the
row still holds what was read.

A row that holds a list where the model now declares one `Date` can be saved again. A change of any other field was
refused with `base.error.invalidField` since such values are refused. A write that brings a list there still is.

Live lists that read a document once more, as two of its writes overlapped, now do this as well:

- A list whose filter names a `field.secret` keeps the row. That read left secret fields out, so the row went from the
  list, and any list of a model with a secret field was told of the write twice.
- A list that was closed and opened again within half a minute is told of a row by what it holds then. It could keep an
  older value, or a count that was one off, while another list of the model stayed open.
- Two writes that differ in a `Map` alone end at what is stored.
- The server remembers what it told of large documents up to a size. Saving 2,000 documents of 100 KB with a list of
  their model open held 400 MB and more until the next write.

API-compatible: the new method and the new last argument of `mergeDocument` are additions; existing code compiles as it
is.
