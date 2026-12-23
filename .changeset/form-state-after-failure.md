---
"akanjs": patch
---

A form recovers from a request that failed:

- `<model>Submit.loading` goes back to `false` when the save fails. It stayed `true`, so a save button of your own that
  reads it kept spinning. What `check<Model>Submitable` decides during a save is no longer overwritten when it ends.
- An uploaded file whose status could not be read once is asked about again, within the two minutes it is watched for.
  One failed read left it shown as uploading until the page was loaded again.
