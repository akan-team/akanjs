---
"akanjs": minor
"@akanjs/cli": minor
"@akanjs/devkit": minor
---

feat(cli): add-field reaches a library and writes optional fields; `@Try()` works in both decorator modes; `akan preview` marks a sign-in wall

- The `add-field` and `add-enum-field` workflows plan and apply against a library (`--app shared` resolves to
  `libs/shared`) instead of predicting `apps/<name>` paths.
- `--optional` (`-O`) on `akan workflow plan add-field|add-enum-field` and on `akan add-field|add-enum-field` writes
  `field(Type).optional()`.
- A dictionary whose chain is out of the conventional order is now a warning on apply, not a failure: add-field
  never reorders it.
- `@Try()`, `@Transaction()` and `@Toast()` take both the legacy `(target, key, descriptor)` call and the standard
  `(method, context)` call. Bun picks the mode from the tsconfig of the folder it runs in, so a script run outside the
  app's folder no longer breaks them.
- `akan preview` marks a page that stops at a sign-in form, or lands on a sign-in path, as `auth` instead of `ok`, and
  says whether to declare `preview.signIn`, that `--anonymous` was passed, or that the session did not reach the page.
  A page whose own path names a sign-in page is not marked. The exit code is unchanged.

`akanjs/server` exports the type `MethodWrapDecorator`. `PreviewProbeResult` (`@akanjs/devkit/preview`) gains
`signInForm`, and the preview report gains `anonymous` and a page's `signInWall`. No upgrade step is needed.
