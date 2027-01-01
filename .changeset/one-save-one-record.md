---
"akanjs": patch
---

Saving a new form again after its answer was lost no longer makes a second record. On a line that drops, the record was often stored while the form said "Cannot reach the server", and every further press stored it once more; Chrome sends a request again by itself there, so one press could store several. A signed-in person's `create<Model>InForm` and `submit<Model>` now send one `Idempotency-Key` until the save is answered, and pressing again opens the record that was made. A form edited in between is saved as a new one. A save that is still running when it is sent again is waited for, up to a minute. An app or a page on another origin sends the key once its server is known to answer the browser's preflight itself; the chart's `ingress.cors` now lets it through as well.
