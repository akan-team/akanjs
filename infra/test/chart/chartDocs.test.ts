import { describe, expect, it } from "bun:test";
import path from "node:path";
import { AppChart } from "./AppChart";

const template = await Bun.file(path.join(AppChart.root, "templates/app.yaml")).text();
const page = await Bun.file(path.join(import.meta.dir, "../../../apps/akan/page/(docs)/cheatsheet/dev/k8s.tsx")).text();

const readKeys = () => {
  const roots = new Map([
    [".Values", ""],
    ["$.Values", ""],
    ["$config", "<branch>."],
  ]);
  for (const [, name = "", root = "", key = ""] of template.matchAll(
    /\{\{- (\$\w+) := (?:default dict )?(\$config|\.Values)\.(\w+)(?: \| default .*)? \}\}/g,
  ))
    roots.set(name, `${roots.get(root)}${key}.`);
  const keys = new Set<string>();
  for (const [, root = "", key = ""] of template.matchAll(/(?<![\w.$])((?:\$\w*)?\.Values|\$\w+)\.([\w.]+)/g))
    if (roots.has(root)) keys.add(`${roots.get(root)}${key}`);
  for (const [, names = "", source = ""] of template.matchAll(
    /dig ((?:"\w+" )+)\S+ (\$\w+|\.(?= )|\(\.Values\.\w+ \| default dict\))/g,
  )) {
    const root = source === "." ? "ingress." : (roots.get(source) ?? `${/\.Values\.(\w+)/.exec(source)?.[1]}.`);
    if (!source.startsWith("$") || roots.has(source))
      keys.add(`${root}${[...names.matchAll(/\w+/g)].map(([name]) => name).join(".")}`);
  }
  return [...keys].toSorted();
};
const documentedKeys = () => {
  const start = page.indexOf("const valueKeys = [");
  const table = page.slice(start, page.indexOf("\n    ];", start));
  return [...table.matchAll(/^ {8}key: "([^"]+)",$/gm)].map(([, key = ""]) => key);
};
const within = (key: string, parent: string) => key === parent || key.startsWith(`${parent}.`);

describe("the Kubernetes page's table of values", () => {
  const read = readKeys();
  const documented = documentedKeys();

  it("names every value the chart's template reads", () => {
    expect(read).toEqual(expect.arrayContaining(["<branch>.app.pods", "ingress.cors.enabled", "subRoutes"]));
    const missing = read.filter((key) => !documented.some((known) => within(key, known) || within(known, key)));
    expect(missing).toEqual([]);
  });

  it("names no value the template does not read, and none twice", () => {
    expect(documented.filter((known) => !read.some((key) => within(key, known)))).toEqual([]);
    expect(new Set(documented).size).toBe(documented.length);
  });
});

it("the Kubernetes page shows a Gateway that serves the app on its HTTPS listener alone and sends plain HTTP there", () => {
  const example = /code=\{`(httpRoute:[^`]*)`\}/.exec(page)?.[1] ?? "";
  const listener = (sectionName: string) => [{ name: "public", namespace: "gateway", sectionName }];
  expect(Bun.YAML.parse(example)).toEqual({
    httpRoute: { parentRefs: listener("https"), redirectRefs: listener("http") },
  });
});
