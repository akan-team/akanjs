---
"akanjs": patch
---

A dialog no longer opens by itself after a form page. Where a page draws a form with `Load.Edit` and a list offers the same form in a dialog (`Model.New`, or `Model.Edit` on the row of the same record), leaving the form page for the list opened that dialog over the list, with nothing pressed, also when another page came in between. It now opens only when somebody presses for it. In an app, a form page comes back with its own form and what was typed in it, also from under another form page, a detail page or a list of the same model, whether a dialog opened there was closed or is still open. Before, such a page came back empty, or with the words of the other form.
