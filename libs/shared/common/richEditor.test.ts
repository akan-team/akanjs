import { describe, expect, it } from "bun:test";
import { RichEditor } from "./richEditor";

const mention = (refName: string, refId: string, label: string) => ({
  type: "akan-mention",
  text: `@${label}`,
  refName,
  refId,
  label,
  format: 0,
  detail: 1,
  mode: "token",
  style: "",
  version: 1,
});

const doc = (...children: unknown[]) => ({
  root: { type: "root", format: "", indent: 0, version: 1, direction: null, children },
});

describe("RichEditor.collectMentions", () => {
  it("collects mentions from nested blocks", () => {
    const content = doc(
      { type: "paragraph", children: [{ type: "text", text: "cc " }, mention("admin", "a1", "kangmin")] },
      {
        type: "akan-callout",
        children: [
          {
            type: "list",
            children: [{ type: "listitem", children: [mention("user", "u1", "hana")] }],
          },
        ],
      },
    );

    expect(RichEditor.collectMentions(content)).toEqual([
      { refName: "admin", refId: "a1" },
      { refName: "user", refId: "u1" },
    ]);
  });

  it("de-duplicates repeated references but keeps distinct models with the same id", () => {
    const content = doc(
      { type: "paragraph", children: [mention("admin", "a1", "kangmin"), mention("admin", "a1", "kangmin")] },
      { type: "paragraph", children: [mention("user", "a1", "hana")] },
    );

    expect(RichEditor.collectMentions(content)).toEqual([
      { refName: "admin", refId: "a1" },
      { refName: "user", refId: "a1" },
    ]);
  });

  it("returns [] for wiped, legacy, or garbage content", () => {
    expect(RichEditor.collectMentions(null)).toEqual([]);
    expect(RichEditor.collectMentions(undefined)).toEqual([]);
    expect(RichEditor.collectMentions([])).toEqual([]);
    expect(RichEditor.collectMentions("string")).toEqual([]);
    expect(RichEditor.collectMentions({ "block-1": { type: "Paragraph" } })).toEqual([]);
    expect(
      RichEditor.collectMentions(doc({ type: "paragraph", children: [{ type: "text", text: "@notAMention" }] })),
    ).toEqual([]);
  });

  it("ignores a mention node missing its ref fields", () => {
    expect(
      RichEditor.collectMentions(doc({ type: "paragraph", children: [{ type: "akan-mention", text: "@ghost" }] })),
    ).toEqual([]);
  });
});

const textNode = (value: string) => ({ type: "text", text: value, version: 1 });
const textMention = (label: string) => ({
  type: "akan-mention",
  text: `@${label}`,
  refName: "videoObj",
  refId: "6a950544d6109ed679667ac9",
  label,
  version: 1,
});
const textDoc = (children: object[]) => ({
  root: { type: "root", version: 1, children: [{ type: "paragraph", version: 1, children }] },
});

describe("RichEditor.withMentionImages", () => {
  const withImage = { ...mention("user", "u2", "mina"), imageUrl: "/api/mina.png" };
  const content = doc({
    type: "paragraph",
    children: [mention("user", "u1", "hana"), withImage, mention("ticket", "t1", "Crash")],
  });

  it("lists only the mentions that carry no avatar snapshot", () => {
    expect(RichEditor.imagelessMentions(content)).toEqual([
      { refName: "user", refId: "u1" },
      { refName: "ticket", refId: "t1" },
    ]);
  });

  it("fills an imageless mention and keeps a snapshot it already has", () => {
    const images: { [key: string]: string } = { "user:u1": "/api/hana.png", "user:u2": "/api/other.png" };
    const filled = RichEditor.withMentionImages(content, ({ refName, refId }) => images[`${refName}:${refId}`]);
    const [hana, mina, ticket] = (filled.root.children[0] as { children: unknown[] }).children;
    expect(hana).toMatchObject({ refId: "u1", imageUrl: "/api/hana.png" });
    expect(mina).toMatchObject({ refId: "u2", imageUrl: "/api/mina.png" });
    expect(ticket).not.toHaveProperty("imageUrl");
    expect(RichEditor.imagelessMentions(filled)).toEqual([{ refName: "ticket", refId: "t1" }]);
  });
});

describe("RichEditor.extractTextFromContent", () => {
  /* 사람이 읽는 자리(미리보기·검색)는 누가 불렸는지 보이는 편이 낫다 — 멘션은 글자로 남는다. */
  it("멘션을 그대로 둔다", () => {
    const content = textDoc([textNode("바닥의 "), textMention("운동화")]);
    expect(RichEditor.extractTextFromContent(content).trim()).toBe("바닥의 @운동화");
  });

  it("keeps line breaks, tabs and block boundaries as whitespace", () => {
    const content = doc(
      { type: "paragraph", children: [textNode("line one"), { type: "linebreak" }, textNode("line two")] },
      { type: "code", children: [textNode("a"), { type: "tab" }, textNode("b")] },
      { type: "akan-callout", children: [textNode("note")] },
      { type: "paragraph", children: [textNode("after")] },
    );
    expect(RichEditor.extractTextFromContent(content)).toBe("line one\nline two\na\tb\nnote\nafter\n");
  });

  it("빈 값·이상한 값에도 안 터진다", () => {
    expect(RichEditor.extractTextFromContent(null)).toBe("");
    expect(RichEditor.extractTextFromContent([])).toBe("");
    expect(RichEditor.extractTextFromContent("문자열")).toBe("");
    expect(RichEditor.extractTextFromContent([null, 1])).toBe("");
    expect(RichEditor.extractTextFromContent(doc(null, { type: "paragraph", children: [null, textNode("ok")] }))).toBe(
      "ok\n",
    );
  });
});

describe("RichEditor.contentFromMarkdown", () => {
  const blocks = (markdown: string) =>
    (RichEditor.contentFromMarkdown(markdown).root as { children: { type: string }[] }).children;

  it("gives an empty document one empty paragraph", () => {
    expect(blocks("") as unknown[]).toEqual([
      { children: [], direction: null, format: "", indent: 0, type: "paragraph", version: 1 },
    ]);
  });

  it("reads a horizontal rule, which the editor's own transformer set adds", () => {
    expect(blocks("above\n\n---\n\nbelow").map((block) => block.type)).toEqual([
      "paragraph",
      "horizontalrule",
      "paragraph",
    ]);
    expect(blocks("***")[0].type).toBe("horizontalrule");
    expect(blocks("___")[0].type).toBe("horizontalrule");
  });

  it("keeps markdown syntax literal inside a code span and a code fence", () => {
    expect(RichEditor.extractTextFromContent(RichEditor.contentFromMarkdown("`**not bold**`")).trim()).toBe(
      "**not bold**",
    );
    expect(RichEditor.extractTextFromContent(RichEditor.contentFromMarkdown("```\n# not a heading\n```")).trim()).toBe(
      "# not a heading",
    );
  });

  it("round-trips a mention through collectMentions", () => {
    expect(RichEditor.collectMentions(RichEditor.contentFromMarkdown("cc @[Kim](mention:user/u1)"))).toEqual([
      { refName: "user", refId: "u1" },
    ]);
  });

  it("extracts the plain text a searchable mirror stores", () => {
    const text = RichEditor.extractTextFromContent(
      RichEditor.contentFromMarkdown("## Progress\n\n- **API** done\n- db pending"),
    );
    expect(text).toContain("Progress");
    expect(text).toContain("API");
    expect(text).toContain("db pending");
  });

  it("leaves an unterminated code fence as a code block rather than losing the rest", () => {
    const [block] = blocks("```ts\nconst a = 1;");
    expect(block.type).toBe("code");
    expect(RichEditor.extractTextFromContent(RichEditor.contentFromMarkdown("```ts\nconst a = 1;"))).toContain(
      "const a = 1;",
    );
  });
});

describe("RichEditor.fileIdsOf", () => {
  it("collects the files a body embeds, nested ones and a drawing's included, once each", () => {
    const content = doc(
      { type: "akan-image", fileId: "img-1", version: 1 },
      { type: "paragraph", children: [{ type: "akan-file", fileId: "pdf-1", version: 1 }] },
      { type: "akan-excalidraw", scene: { files: { a: { id: "draw-1" }, b: null } }, version: 1 },
      { type: "akan-video", fileId: "img-1", version: 1 },
    );
    expect(RichEditor.fileIdsOf(content).sort()).toEqual(["draw-1", "img-1", "pdf-1"]);
  });

  it("reads nothing from a body with no file nodes or from junk", () => {
    expect(RichEditor.fileIdsOf(doc({ type: "paragraph", children: [{ type: "text", text: "hi" }] }))).toEqual([]);
    expect(RichEditor.fileIdsOf({ type: "akan-image", fileId: 3 })).toEqual([]);
    expect(RichEditor.fileIdsOf(null)).toEqual([]);
    expect(RichEditor.fileIdsOf("garbage")).toEqual([]);
  });
});
