---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A selector of two attributes in code, such as `document.querySelector('[hidden][data-id="room:1"]')`, no longer costs a
built app its variant rules. The scan for class names took it for a property of Tailwind's, and the rule made of it let
the build drop every `md:`, `hover:`, `dark:` and `print:` rule of that stylesheet, without a word.
