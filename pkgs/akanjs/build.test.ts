import { describe, expect, test } from "bun:test";
import { stripNonJsdocCommentsFromSource } from "./build";

describe("stripNonJsdocCommentsFromSource", () => {
  test("removes comments and keeps a JSDoc, never text in a string that looks like a comment", () => {
    const source = `// file header
/** Kept. */
export const script = \`
case "$1" in
    /*) printf '%s' "$1" ;;
    *) printf '%s' "$2" ;;
esac
// a line of the script
for d in */"$NAME"/*; do :; done
\`;

const value = 1 /* inline */ + 2; // trailing
const joined = 1/* between */+2;
const object = {
  a: 1,
  // before the closing brace
};
`;

    expect(stripNonJsdocCommentsFromSource(source, "script.ts")).toBe(`/** Kept. */
export const script = \`
case "$1" in
    /*) printf '%s' "$1" ;;
    *) printf '%s' "$2" ;;
esac
// a line of the script
for d in */"$NAME"/*; do :; done
\`;

const value = 1 + 2;
const joined = 1 +2;
const object = {
  a: 1,
};
`);
  });

  test("keeps JSX text that holds a `//` and removes a comment in a JSX expression", () => {
    const source = `export const Link = () => (
  <a href="https://example.com">
    // not a comment
    {/* a comment */}
  </a>
);
`;

    expect(stripNonJsdocCommentsFromSource(source, "Link.tsx")).toBe(`export const Link = () => (
  <a href="https://example.com">
    // not a comment
    {}
  </a>
);
`);
  });
});
