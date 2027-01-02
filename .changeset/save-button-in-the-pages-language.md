---
"akanjs": patch
---

The save button of an open form follows the page. It kept the text, the language and the handlers it was first drawn with, so after a switch of language a form in German still said "Create Comment", a changed `submitText` was not shown, and `onSubmit`, `submitOption`, `renderSubmit` and `onCancel` ran as they were when the form opened. Each is now the one the page gives last, and the button keeps the focus through the change.
