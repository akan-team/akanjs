---
"akanjs": patch
"@akanjs/devkit": patch
---

The default colors of `akanjs/ui` can be read: text has a contrast of 4.5 and the edge of a field one of 3, as WCAG AA
asks, in both themes.

- In the light theme `--success`, `--open` and `--warning` are one step darker, and `--muted-foreground` is slightly
  darker. In the dark theme the text over red and blue is dark, as it is over green and yellow.
- `--input`, the edge of `Input`, `Select`, `Radio` and an outlined `Button`, is a grey one sees.
- Captions, hints and placeholders in the components are drawn at 60% of `--foreground` or more. They were as faint as
  25%. This reaches an app with colors of its own too.
- `Switch variant="accent"` keeps its edge when it is on.

`akan create-application` writes the new values. An app that sets its own tokens keeps them. One that sets only
`--destructive` or `--info` for the dark theme now adds the `-foreground` of it, since the text there turned dark. For the
old colors, put these in `page/styles.css` after the import:

```css
:root,
[data-theme="dark"] {
  --info-foreground: #ffffff;
  --destructive-foreground: #fafafa;
  --input: #262626;
}
[data-theme="light"] {
  --success: #16a34a;
  --warning: #d97706;
  --open: #16a34a;
  --muted-foreground: #737373;
  --input: #e5e5e5;
}
```
