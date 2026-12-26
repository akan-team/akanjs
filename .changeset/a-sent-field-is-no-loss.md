---
"akanjs": patch
---

A page that is open over a deploy asks before it reloads over what somebody typed. It no longer asks for a text the server
has: once a mutation was taken, the fields whose text it carried do not count until somebody types into them again. A
sign-in, each step of a sign-up, a form of your own without a store and a page that stays open after its "Save" go on by
themselves over a deploy. Before, a sign-in with the right password stayed where it was and spoke of unsaved changes.

A mutation that was refused changes nothing: what was typed still counts, and so does every field the mutation did not
carry. A picked file no longer counts, as its field goes on naming it after the upload.

A page opened seconds before its server restarts asks too. The code of these notices comes with the first text typed, or
two seconds after the page, and is asked for again after a second and then ever later where the server could not give
it. Before, such a page never asked and reloaded over what was typed.

API-compatible: nothing was added or removed.
