import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { configureTestEnv } from "akanjs/test";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isElementNode,
  COMMAND_PRIORITY_LOW,
  createEditor,
  type LexicalEditor,
} from "lexical";
import { createElement } from "react";
import { renderToString } from "react-dom/server.browser";

import type { AgentEditAsk, AgentEditProposal } from "../agentProposal";

configureTestEnv();

type Args = Record<string, unknown>;
interface Tool {
  guard?: (args: Args) => string | true;
  confirm?: (args: Args) => string | false;
  run: (...args: unknown[]) => Promise<unknown>;
}

const originalWindow = globalThis.window;
const tools = new Map<string, Tool>();
const argOrder = ["op", "index", "markdown", "to", "find", "replaceWith", "startsWith"];
let editor: LexicalEditor;
let commands: typeof import("../agentProposal");
let draw: () => void;

const editorOf = (...texts: string[]) => {
  const made = createEditor({
    namespace: "akan-test",
    onError: (error) => {
      throw error;
    },
  });
  made.update(
    () => {
      for (const text of texts) $getRoot().append($createParagraphNode().append($createTextNode(text)));
    },
    { discrete: true },
  );
  return made;
};
const texts = () =>
  editor.getEditorState().read(() =>
    $getRoot()
      .getChildren()
      .map((block) => block.getTextContent()),
  );
const type = (index: number, text: string) => {
  editor.update(
    () => {
      const block = $getRoot().getChildAtIndex(index);
      if ($isElementNode(block)) block.append($createTextNode(text));
    },
    { discrete: true },
  );
};
const addFirst = (text: string) => {
  editor.update(
    () => {
      $getRoot()
        .getFirstChild()
        ?.insertBefore($createParagraphNode().append($createTextNode(text)));
    },
    { discrete: true },
  );
};
const edit = () => {
  const tool = tools.get("editBodyBlocksOnNote");
  if (!tool) throw new Error("the edit tool was not published");
  return {
    guard: (args: Args) => tool.guard?.(args),
    confirm: (args: Args) => tool.confirm?.(args),
    run: async (args: Args) => {
      const verdict = tool.guard?.(args) ?? true;
      return verdict === true ? await tool.run(...argOrder.map((name) => args[name])) : verdict;
    },
  };
};
const proposed = async (args: Args): Promise<AgentEditProposal> => {
  let proposal: AgentEditProposal | null = null;
  const off = editor.registerCommand(
    commands.PROPOSE_AGENT_EDIT_COMMAND,
    (made) => {
      proposal = made;
      return true;
    },
    COMMAND_PRIORITY_LOW,
  );
  await edit().run(args);
  off();
  if (!proposal) throw new Error("nothing was proposed");
  return proposal;
};

beforeAll(async () => {
  void mock.module("@lexical/react/LexicalComposerContext", () => ({ useLexicalComposerContext: () => [editor] }));
  void mock.module("@libs/shared/client", () => ({
    st: {
      tool: (name: string | null, option: Omit<Tool, "run">) => {
        const builder = {
          desc: () => builder,
          arg: () => builder,
          opt: () => builder,
          exec: (run: Tool["run"]) => {
            if (name) tools.set(name, { ...option, run });
          },
        };
        return builder;
      },
    },
  }));
  commands = await import("../agentProposal");
  const { AgentFieldProvider } = await import("../agentField");
  const { AgentRichPlugin } = await import("./AgentRichPlugin");
  const field = {
    name: "setBodyOnNote",
    blockBase: "BodyBlocksOnNote",
    features: [],
    content: () => editor.getEditorState().toJSON(),
    commit: async (mutate: () => void) => {
      editor.update(mutate, { discrete: true });
    },
  };
  draw = () => {
    renderToString(createElement(AgentFieldProvider, { value: field }, createElement(AgentRichPlugin)));
  };
  Object.defineProperty(globalThis, "window", {
    value: { matchMedia: () => ({ matches: true }) },
    configurable: true,
  });
});
afterAll(() => {
  Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
});
beforeEach(() => {
  editor = editorOf("one", "two", "three");
  draw();
});

describe("AgentRichPlugin", () => {
  it("swaps the words that were meant, and refuses with what to give instead", async () => {
    editor = editorOf("The visitor asks what this is, and is it open today.", "a catalog", "a cat, a cat");
    draw();
    await edit().run({ op: "text", index: 0, find: "is it", replaceWith: "is the shop" });
    expect(texts()[0]).toBe("The visitor asks what this is, and is the shop open today.");
    expect(await edit().run({ op: "text", index: 1, find: "cat", replaceWith: "dog" })).toContain('inside "catalog"');
    expect(await edit().run({ op: "text", index: 2, find: "cat", replaceWith: "dog" })).toContain("2 times");
    expect(texts().slice(1)).toEqual(["a catalog", "a cat, a cat"]);
  });

  it("applies a proposal whose block nobody touched, wherever it stands now", async () => {
    const proposal = await proposed({ op: "remove", index: 1 });
    addFirst("new");
    type(1, " more");
    expect(await proposal.apply()).toBeNull();
    expect(texts()).toEqual(["new", "one more", "three"]);
  });

  it("refuses a proposal whose block was changed since, and leaves it readable", async () => {
    const proposal = await proposed({ op: "replace", index: 1, markdown: "**second**" });
    type(1, ", typed meanwhile");
    expect(await proposal.apply()).toContain("changed since");
    expect(texts()).toEqual(["one", "two, typed meanwhile", "three"]);
    expect(proposal.markdown).toBe("**second**");
    expect(proposal.targetRange()).toBeNull();
  });

  it("refuses a proposal over several blocks once one of them was changed", async () => {
    const proposal = await proposed({ op: "remove", index: 0, to: 2 });
    type(2, " more");
    expect(await proposal.apply()).toContain("changed since");
    expect(texts()).toEqual(["one", "two", "three more"]);
  });

  it("writes a proposal once, however often it is accepted", async () => {
    const proposal = await proposed({ op: "replace", index: 1, markdown: "**second**" });
    expect(await proposal.apply()).toBeNull();
    expect(await proposal.apply()).toContain("changed since");
    expect(texts()).toEqual(["one", "second", "three"]);
  });

  it("runs an approved call on the blocks the person was asked about", async () => {
    const off = editor.registerCommand(
      commands.ASK_AGENT_EDIT_COMMAND,
      (ask: AgentEditAsk) => {
        ask.message = "Remove this block?";
        return true;
      },
      COMMAND_PRIORITY_LOW,
    );
    const args = { op: "remove", index: 1 };
    expect(edit().confirm(args)).toBe("Remove this block?");
    addFirst("new");
    expect(edit().confirm(args)).toBe("Remove this block?");
    await edit().run(args);
    expect(texts()).toEqual(["new", "one", "three"]);

    expect(edit().confirm(args)).toBe("Remove this block?");
    type(1, " more");
    expect(await edit().run(args)).toContain("changed since");
    expect(texts()).toEqual(["new", "one more", "three"]);
    off();
  });
});
