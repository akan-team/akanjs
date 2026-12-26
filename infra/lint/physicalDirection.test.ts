import { afterAll, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const workspace = await realpath(await mkdtemp(path.join(tmpdir(), "akan-physical-direction-")));

afterAll(async () => {
  await rm(workspace, { recursive: true, force: true });
});

//? `// @flag <class>` marks each line the rule reports and the class it proposes there.
const source = `
export const margin = "flex ml-auto"; // @flag ms
export const pulled = "z-10 -mr-8"; // @flag me
export const padded = cn("px-5", back && "pl-14"); // @flag ps
export const placed = "absolute top-1/2 right-2 -translate-y-1/2"; // @flag inset-e
export const measured = "left-[calc(50%+0.5rem)]"; // @flag inset-s
export const responsive = "md:border-0 md:border-l"; // @flag border-s
export const thick = "border-r-2"; // @flag border-e
export const corner = "rounded-tl-box"; // @flag rounded-ss
export const aligned = \`w-full text-left \${size}\`; // @flag text-start
export const chevron = "ml-auto group-open:rotate-180"; // @flag ms
export const nested = "[&_td]:text-right"; // @flag text-end
export const file = "file:mr-3"; // @flag me
export const logical = "ms-auto -me-8 ps-14 inset-s-2 border-s rounded-ss-box text-start";
export const bothSides = "mx-auto px-3 inset-x-0 border-x";
export const centred = "absolute left-1/2 -translate-x-1/2";
export const arrow = "bg-[position:calc(100%-9px)_50%] pr-7 pl-3";
export const edges = { left: "-right-1", right: "-left-1", top: "-bottom-1" };
export const words = ["left", "right", "pr-review", "left-pad", "border-red", "text-leftover"];
`;

test("repo/no-physical-direction names the logical class, and passes what a physical move or a named side sets", async () => {
  await Bun.write(path.join(workspace, "look.ts"), source);
  await Bun.write(
    path.join(workspace, "bunfig.toml"),
    [
      "[lint]",
      `plugins = [${JSON.stringify(path.join(import.meta.dir, "repoLintPlugin.ts"))}]`,
      'categories = { correctness = "off" }',
      "[lint.rules]",
      '"repo/no-physical-direction" = "error"',
    ].join("\n"),
  );
  const proc = Bun.spawn([process.execPath, "lint", "--no-script", "-f", "json", "."], {
    cwd: workspace,
    stdout: "pipe",
    stderr: "inherit",
  });
  const [linted] = JSON.parse(await new Response(proc.stdout).text()) as {
    messages: { line: number; message: string }[];
  }[];
  const reported = linted?.messages
    .toSorted((one, other) => one.line - other.line)
    .map(({ line, message }) => `${line} ${message.match(/write `([\w-]+)`/)?.[1]}`);
  const flagged = source.split("\n").flatMap((line, index) => {
    const [, logical] = line.split("// @flag ");
    return logical ? [`${index + 1} ${logical}`] : [];
  });
  expect(reported).toEqual(flagged);
});
