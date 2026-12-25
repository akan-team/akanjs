import { describe, expect, test } from "bun:test";
import { FontDeclarations } from "./fontDeclarations";

const read = (list: string, head = "") => {
  const source = `import { rootLayout } from "akanjs/client";\nimport { imported } from "../common/fonts";\n${head}\nexport default rootLayout().fonts(${list}).render(({ children }) => children);\n`;
  const { fonts, unread } = new FontDeclarations(source, "apps/shop/page/_layout.tsx");
  return { fonts, unread: [...unread.values()] };
};

const regular = { src: "/fonts/A.woff2", weight: 400 };
const literal = '{ name: "a", paths: [{ src: "/fonts/A.woff2", weight: 400 }] }';

describe("FontDeclarations", () => {
  test("reads the list wherever this file writes it: inline, in a const, a spread, a shorthand, a template", () => {
    const declared = { fonts: [{ name: "a", paths: [regular] }], unread: [] };

    expect(read(`[${literal}]`)).toEqual(declared);
    expect(read("fonts", `const fonts = [${literal}] satisfies ReactFont[];`)).toEqual(declared);
    expect(read("[...fonts]", `const fonts = [${literal}] as const;`)).toEqual(declared);
    expect(
      read(
        "[brand]",
        `const base = { name: "a" };\nconst regular = { src: "/fonts/A.woff2", weight: 400 };\nconst brand = { ...base, paths: [regular] };`,
      ),
    ).toEqual(declared);
    expect(read('[{ ["name"]: "a", paths }]', 'const paths = [{ src: "/fonts/A.woff2", weight: 400 }];')).toEqual(
      declared,
    );
    expect(
      read(
        `[{ name: "a", paths: [{ src: \`\${folder}/\${file}.woff2\`, weight: 400 }] }]`,
        'const folder = "/fonts";\nconst file = "A";',
      ),
    ).toEqual(declared);
  });

  test("reads every field the build uses, so the name of a file is the one the page asks for", () => {
    const subsets = 'subsets: korean, split: "auto", subsetText, optimize: undefined';
    const head = 'const korean = ["latin", "ks-x-1001"];\nconst subsetText = "가";';

    expect(read(`[{ name: "a", paths: [{ src: "/fonts/A.woff2", weight: 400 }], ${subsets} }]`, head)).toEqual({
      fonts: [{ name: "a", paths: [regular], subsets: ["latin", "ks-x-1001"], split: "auto", subsetText: "가" }],
      unread: [],
    });
  });

  test("names the value it cannot read, wherever it is in the entry, and leaves that entry out", () => {
    const refusals = {
      imported: "imported",
      "[...imported]": "imported",
      "isKorean ? [] : []": "isKorean ? [] : []",
      "[brand(400)]": "brand(400)",
      '[{ name: "a", paths: weights.map(faceOf) }]': "weights.map(faceOf)",
      '[{ name: "a", paths: [{ src: srcOf(400), weight: 400 }] }]': "srcOf(400)",
      '[{ name: "a", paths: [], subsets: imported }]': "imported",
      '[{ name: "a", paths: [], [key]: true }]': "[key]: true",
      '[{ name: "a", paths: [], ...imported.brand }]': "imported.brand",
      '[{ name: "a" }]': '{ name: "a" }',
      later: "later",
      loop: "loop",
    };
    const head = "let later = [];\nconst loop = [...loop];";
    for (const [list, text] of Object.entries(refusals))
      expect(read(list, head)).toEqual({ fonts: [], unread: [text] });
    expect(read(`[${literal}, brand(700)]`)).toEqual({
      fonts: [{ name: "a", paths: [regular] }],
      unread: ["brand(700)"],
    });
  });

  test("asks for no value of what the page alone reads", () => {
    const list =
      '[{ name: "a", default: isDefault(), paths: [{ src: "/fonts/A.woff2", weight: 400, preload: isFirst }] }]';

    expect(read(list)).toEqual({ fonts: [{ name: "a", paths: [regular] }], unread: [] });
  });

  test("declares nothing where the root layout has no .fonts()", () => {
    const { fonts, unread } = new FontDeclarations("export default page().render(() => null);\n", "a.tsx");
    expect({ fonts, unread: unread.size }).toEqual({ fonts: [], unread: 0 });
  });
});
