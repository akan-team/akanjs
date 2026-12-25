import { describe, expect, it } from "bun:test";
import { configureTestEnv } from "akanjs/test";
import { $createParagraphNode, $createTextNode, $getRoot, createEditor, type SerializedElementNode } from "lexical";

configureTestEnv();
const { akanEditorNodes } = await import("../config");
const { $dropFiles, $dropMentions } = await import("./dropPlugin.command");

const makeEditor = () => {
  const editor = createEditor({
    namespace: "akan-test",
    nodes: [...akanEditorNodes],
    onError: (error) => {
      throw error;
    },
  });
  editor.update(() => $getRoot().append($createParagraphNode().append($createTextNode("written before"))), {
    discrete: true,
  });
  return editor;
};
const blocksOf = (editor: ReturnType<typeof makeEditor>) =>
  editor.getEditorState().toJSON().root.children as SerializedElementNode[];

describe("$dropMentions", () => {
  const meeting = { refName: "calEvent", refId: "e1", label: "Meeting", href: "/cloud?eventId=e1" };
  const room = { refName: "channel", refId: "c1", label: "general" };

  it("puts each one in as a chip on a line of its own under what is written", () => {
    const editor = makeEditor();
    editor.update(() => $dropMentions(editor, [meeting, room], 0, 0), { discrete: true });
    const [before, line, ...rest] = blocksOf(editor);
    expect(before?.children).toMatchObject([{ text: "written before" }]);
    expect(line?.children.filter((node) => node.type !== "text")).toMatchObject([meeting, room]);
    expect(rest).toEqual([]);
  });
});

describe("$dropFiles", () => {
  const files = [
    { name: "photo.PNG", src: "https://files.invalid/photo.png" },
    { name: "clip.mp4", src: "https://files.invalid/clip.mp4" },
    { name: "terms.pdf", src: "https://files.invalid/terms.pdf" },
  ];
  const srcsIn = (editor: ReturnType<typeof makeEditor>) =>
    blocksOf(editor).flatMap((block) => ("src" in block ? [`${block.type} ${String(block.src)}`] : []));

  it("draws each file as what it is", () => {
    const editor = makeEditor();
    editor.update(() => $dropFiles(editor, files, ["image", "video", "file"], 0, 0), { discrete: true });
    expect(srcsIn(editor)).toEqual([
      "akan-image https://files.invalid/photo.png",
      "akan-video https://files.invalid/clip.mp4",
      "akan-file https://files.invalid/terms.pdf",
    ]);
  });

  it("leaves out a kind the field does not take", () => {
    const editor = makeEditor();
    editor.update(() => $dropFiles(editor, files, ["image"], 0, 0), { discrete: true });
    expect(srcsIn(editor)).toEqual(["akan-image https://files.invalid/photo.png"]);
  });
});
