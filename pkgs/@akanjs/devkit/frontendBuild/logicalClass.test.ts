import { expect, test } from "bun:test";
import { cn } from "akanjs/client";
import { compile } from "tailwindcss";

const overridden: [component: string, app: string][] = [
  ["ms-auto", "ml-0"],
  ["-me-8", "mr-2"],
  ["ps-12", "pl-3"],
  ["pe-5", "pr-1"],
  ["ps-12", "px-1"],
  ["inset-s-4", "left-1"],
  ["-inset-e-2", "-right-1"],
  ["inset-e-4", "inset-x-1"],
  ["border-s", "border-l-4"],
  ["border-e", "border-r-0"],
  ["md:border-s", "md:border-l-0"],
  ["border-s", "border-0"],
  ["text-start", "text-left"],
  ["text-end", "text-right"],
];

//? tailwind-merge keeps `ps-12` beside `pl-3`, which are the same side in one language only, so the stylesheet decides.
test("a physical class an app passes wins over the logical one a component of akanjs/ui has", async () => {
  const { build } = await compile("@theme { --spacing: 0.25rem; --breakpoint-md: 48rem; } @tailwind utilities;");
  const css = build(overridden.flat());
  const placeOf = (name: string) => css.indexOf(`.${name.replaceAll(":", "\\:")} {`);
  const lost = overridden.filter(([component, app]) => {
    expect(placeOf(app)).not.toBe(-1);
    return cn(component, app) !== app && placeOf(app) < placeOf(component);
  });
  expect(lost).toEqual([]);
});
