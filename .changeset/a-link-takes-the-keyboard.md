---
"akanjs": patch
---

A `Link` of a CSR app is a link to the browser too (#1562). Tab passed over every one, and a screen reader read it as
plain text. In a browser it now has the address its press shows, so a click with Ctrl or Cmd, a middle click and "Open
in new tab" do what they do on a server-rendered page; a plain click stays a move inside the app. In a phone or
desktop app, which has no other tab, it draws no address: it is `role="link"`, Tab stops at it and Enter follows it,
and a long press starts nothing new. It looks as it did. A rule of your own CSS for `a[href]` or `:any-link` now takes
in the links of a CSR app in a browser, as it does on a server-rendered page.

A `Link` on either kind of page no longer opens its page for a click that a control inside it stopped with
`stopPropagation()`, as `Model.Remove`, `Model.EditWrapper` and `Popconfirm` do, nor for a click in a dialog that was
opened from it.
