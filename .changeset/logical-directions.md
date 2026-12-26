---
"akanjs": patch
---

The components of `akanjs/ui` set their margins, padding, borders, positions and text alignment with Tailwind's logical
classes (`ms-auto`, `ps-12`, `inset-e-2`, `text-start`) instead of physical ones (`ml-auto`, `pl-12`, `right-2`,
`text-left`). In a left-to-right language they draw the same as before.

- A physical class you pass as `className` still wins over the component's own.
- A logical class you pass now wins as well. Until now `inputClassName="ps-4"` on an `Input` with an icon had no effect.
- This is not support for right-to-left languages: drawers, swipes, page transitions and arrow keys still assume left to
  right. If your app sets `dir="rtl"` on a page itself, look at that page again, because the changed parts now follow it.
