import { expect, test } from "bun:test";
import path from "node:path";

const root = import.meta.dir;
const sources = [...new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd: root })].filter(
  (rel) => !/\.(test|spec|fixture)\.tsx?$/.test(rel),
);

//? High contrast drops the ring, a shadow, so the focus is seen there by the outline `outline-hidden` keeps.
//? Given without a variant of focus, that outline is there at all times, and a field at rest looks focused.
test("a control that takes the browser's outline away keeps one for high contrast, while it has the focus", async () => {
  const found: string[] = [];
  for (const rel of sources) {
    const text = await Bun.file(path.join(root, rel)).text();
    for (const [name] of text.matchAll(/(?:[\w-]+:)*outline-(?:none|hidden)\b/g))
      if (!/^focus(?:-visible|-within)?:outline-hidden$/.test(name)) found.push(`${rel} ${name}`);
  }
  expect(found).toEqual([]);
});

const highContrast = async () => {
  const styles = await Bun.file(path.join(root, "styles.css")).text();
  return /@media \(forced-colors: active\) \{\n([\s\S]*?)\n\}/.exec(styles)?.[1] ?? "";
};

test("what keeps its own colors there gives the outline of the focus one too, as the browser does not", async () => {
  const rules = (await highContrast()).split("\n  }\n").filter((rule) => rule.includes("forced-color-adjust: none"));
  expect(rules).toHaveLength(1);
  expect(rules[0]).toContain("outline-color: CanvasText;");
});

test("the states a background alone told apart have a color of high contrast", async () => {
  const block = await highContrast();
  const colorOf = (selector: string) => {
    const from = block.indexOf(selector);
    return from < 0 ? null : /background-color: (\w+);/.exec(block.slice(from))?.[1];
  };
  expect([
    colorOf('[aria-current]:not([aria-current="false"])'),
    colorOf('[aria-pressed="true"]'),
    colorOf('[role="tab"][aria-selected="true"]'),
    colorOf('[role="option"][data-active="true"]'),
    colorOf('[role="switch"][aria-checked="true"]'),
    colorOf('[role="switch"] > span'),
    colorOf('[role="radio"][aria-checked="true"]'),
  ]).toEqual(["Highlight", "Highlight", "Highlight", "Highlight", "Highlight", "ButtonText", "ButtonText"]);
});
