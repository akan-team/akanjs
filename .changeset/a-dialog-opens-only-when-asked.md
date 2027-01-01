---
"akanjs": patch
---

A dialog no longer opens by itself after a form page. Where a page draws a form with `Load.Edit` and a list offers the same form in a dialog (`Model.New`, or `Model.Edit` on the row of the same record), leaving the form page for the list opened that dialog over the list, with nothing pressed, also when another page came in between. It now opens only when somebody presses for it. In an app, a form page that another form page of the same model covered has its own form again on the way back.
