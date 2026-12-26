import { describe, expect, test } from "bun:test";
import path from "node:path";
import type { App } from "../command";
import { tempDirs, writeText } from "../test/testHelpers";
import { VerifyDeadClasses } from "./verifyDeadClasses";

const makeTempRoot = tempDirs("verify-dead-classes-");

const styles = `@import "tailwindcss";
@theme { --color-*: initial; --color-primary: red; }
@utility glow { box-shadow: 0 0 4px red; }
.text-lead { font-size: 2rem; }
`;

const deadIn = async (files: Record<string, string>, checked = Object.keys(files)) => {
  const root = await makeTempRoot();
  await writeText(path.join(root, "apps/demo/page/styles.css"), styles);
  for (const [file, text] of Object.entries(files)) await writeText(path.join(root, file), text);
  const app = {
    name: "demo",
    cwdPath: path.join(root, "apps/demo"),
    workspace: { workspaceRoot: root },
    getTsConfig: async () => ({ compilerOptions: { paths: {} } }),
  } as unknown as App;
  return (await VerifyDeadClasses.found(app, checked)).map(
    ({ file, line, message }) => `${file}:${line} ${message.split('"')[1]}`,
  );
};

describe("VerifyDeadClasses", () => {
  test("names a class written like Tailwind's that the app's stylesheet makes nothing of", async () => {
    expect(
      await deadIn({
        "apps/demo/ui/Card.tsx": `export const Card = ({ wide, className }) => (
  <div className={cn("flex bg-primary bg-primary-light", wide ? "p-4" : "aspect-1", { "md:text-x": wide }, className)}>
    <p className="glow text-lead hover:text-mutedd" />
    <Icon iconClassName={\`mt-2 w-hug \${className} shadow-\${wide}\`} />
  </div>
);
`,
      }),
    ).toEqual([
      "apps/demo/ui/Card.tsx:2 bg-primary-light",
      "apps/demo/ui/Card.tsx:2 aspect-1",
      "apps/demo/ui/Card.tsx:2 md:text-x",
      "apps/demo/ui/Card.tsx:3 hover:text-mutedd",
      "apps/demo/ui/Card.tsx:4 w-hug",
    ]);
  });

  test("says nothing of a string that is no class, a name that is not Tailwind's, or a class some CSS or the file itself defines", async () => {
    expect(
      await deadIn({
        "apps/demo/ui/Side.tsx": `export const Side = ({ side, label }) => (
  <div
    title="text-nothing"
    className={cn(side === "text-side" && "p-1", map["text-key"], l("text-label"), buttonRecipe({ look: "text-only" }))}
  >
    <i className="swiper-slide group/card peer row lead" />
    <i className="text-scoped text-hook" />
    <style>{".text-scoped { color: red; }"}</style>
  </div>
);
export const at = () => document.querySelector(".text-hook");
`,
        "libs/kit/ui/kit.css": ".content-kit { color: red; }\n",
        "libs/kit/ui/Kit.tsx": `export const Kit = () => <i className="content-kit" />;\n`,
      }),
    ).toEqual([]);
  });

  test("leaves to the lint rules what they already refuse", async () => {
    expect(
      await deadIn({
        "apps/demo/ui/Old.tsx": `export const Old = () => <i className="bg-blue-500 bg-base-100 text-error" />;\n`,
      }),
    ).toEqual([]);
  });

  test("reads every component of the app when no file is named, and nothing in an app without Tailwind", async () => {
    const source = `export const Card = () => <i className="aspect-1" />;\n`;
    expect(await deadIn({ "apps/demo/lib/memo/Memo.Unit.tsx": source }, [])).toEqual([
      "apps/demo/lib/memo/Memo.Unit.tsx:1 aspect-1",
    ]);
    expect(await deadIn({ "apps/demo/page/styles.css": ".a { color: red; }\n", "apps/demo/ui/A.tsx": source })).toEqual(
      [],
    );
  });
});
