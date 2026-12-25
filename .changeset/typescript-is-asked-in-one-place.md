---
"@akanjs/cli": patch
"@akanjs/devkit": patch
"@akanjs/language": patch
---

`@akanjs/devkit` and `@akanjs/language` each import the `typescript` package in one module, `util/typescript.ts` and
`typescript.ts`. Parsing, the child walk, modifiers, printing, config reading and program creation are functions there,
so a move to the API of TypeScript 7 changes those modules and not a hundred scanners. TypeScript stays at `^6.0.3`, and
what `akan sync` and `akan build` write is unchanged.
