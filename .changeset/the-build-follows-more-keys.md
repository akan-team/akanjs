---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

Far fewer pages load the texts of every module. The build now follows more of the ways a dictionary key is written, so
code bent to be read can be written plainly again.

- **`l` handed to a function**: `titleOf(l, app)`, `Terms.of(l)`, `new Terms(l)`, `itemsOf({ l })` and `<Row l={l} />`
  are read in the function itself, in the same file or another one of the app and its libs, when it takes it under the
  name `l`.
- **`l.trans` handed on** and `l` in a hook's dependency list read no key and no longer count as one.
- **A key from data that the code compared** is the one it was compared with: `keys.includes(key)`, `keySet.has(key)`,
  `key in table`, `key === "memo.gone"`, `key.startsWith("memo.error.")`, `/^memo\.error\./.test(key)`, in a condition,
  an `if` or an early `return`.
- **A variable or a `useState` typed with its keys** is read by that type, `let` included.
- **An error of any module**: `key.includes(".error.") ? l._(key) : …`, or a prop typed `` `${string}.error.${string}` ``,
  loads the errors of the page's own modules, and another module's once it is shown. It no longer costs every text.
