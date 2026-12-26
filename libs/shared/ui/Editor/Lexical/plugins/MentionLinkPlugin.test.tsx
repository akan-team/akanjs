import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";

class Chip {
  readonly dataset = { mentionHref: "/ticket/1" };
  closest() {
    return this;
  }
}

const originalElement = globalThis.HTMLElement;
const pushed: string[] = [];
const opened: string[] = [];
let isEditable = false;
let press: (keys?: { metaKey?: boolean; ctrlKey?: boolean }) => void;

beforeAll(async () => {
  Object.defineProperty(globalThis, "HTMLElement", { value: Chip, configurable: true, writable: true });
  let onClick: (event: object) => void = () => undefined;
  const editor = {
    isEditable: () => isEditable,
    registerMutationListener: () => () => undefined,
    registerRootListener: (listener: (root: object, previous: null) => void) => {
      listener({ addEventListener: (_: string, listen: typeof onClick) => void (onClick = listen) }, null);
      return () => undefined;
    },
  };
  void mock.module("react", () => ({ useEffect: (run: () => void) => run() }));
  void mock.module("@lexical/link", () => ({}));
  void mock.module("@lexical/react/LexicalComposerContext", () => ({ useLexicalComposerContext: () => [editor] }));
  void mock.module("akanjs/client", () => ({ router: { push: (href: string) => void pushed.push(href) } }));
  void mock.module("@libs/shared/common", () => ({ RichUrl: { internalPath: (href: string) => href } }));
  void mock.module("@libs/util/webkit", () => ({
    useNewWindow: () => ({ openInNewWindow: (href: string) => void opened.push(href) }),
  }));
  const { MentionLinkPlugin } = await import("./MentionLinkPlugin");
  MentionLinkPlugin();
  press = (keys = {}) => {
    onClick({ target: new Chip(), metaKey: false, ctrlKey: false, preventDefault: () => undefined, ...keys });
  };
});
afterAll(() => {
  Object.defineProperty(globalThis, "HTMLElement", { value: originalElement, configurable: true, writable: true });
});
beforeEach(() => {
  pushed.length = 0;
  opened.length = 0;
});

describe("MentionLinkPlugin", () => {
  it("leads to the page on a press in read-only content, and to a new tab with the command key", () => {
    isEditable = false;
    press();
    expect(pushed).toEqual(["/ticket/1"]);
    expect(opened).toEqual([]);
    press({ metaKey: true });
    press({ ctrlKey: true });
    expect(pushed).toEqual(["/ticket/1"]);
    expect(opened).toEqual(["/ticket/1", "/ticket/1"]);
  });

  it("leaves a press in an editor to the caret, and goes there with the command key", () => {
    isEditable = true;
    press();
    expect(pushed).toEqual([]);
    press({ metaKey: true });
    expect(pushed).toEqual(["/ticket/1"]);
    expect(opened).toEqual([]);
  });
});
