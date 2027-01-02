import "../../test/registerDom";
import { afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { act, type ReactElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { mount, setTestEnv } from "../testHelpers.fixture";

let SelectLanguage: typeof import("./SelectLanguage").SelectLanguage;
let lib: typeof import("use-agentic");
let registerClientRuntime: typeof import("akanjs/client").registerClientRuntime;
const registerPage = (lang: string) =>
  registerClientRuntime({
    usePage: () => ({ path: "/", lang, l: Object.assign((key: string) => key, { _: (key: string) => key }) }),
    fetch: { sortKeyMap: new Map() },
  } as never);

beforeAll(async () => {
  setTestEnv("selectlanguagetest");
  process.env.AKAN_PUBLIC_LOCALES = "en,ko,ja";
  process.env.AKAN_PUBLIC_DEFAULT_LOCALE = "en";
  ({ registerClientRuntime } = await import("akanjs/client"));
  registerPage("en");
  ({ SelectLanguage } = await import("./SelectLanguage"));
  lib = await import("use-agentic");
});

const offered = (node: ReactElement) => {
  const { unmount } = mount(node);
  const tool = lib.AgenticSurface.shared.snapshot().tools.find((tool) => tool.name === "setLanguage");
  unmount();
  const properties = tool?.parameters?.properties as { language?: { enum?: string[] } } | undefined;
  return properties?.language?.enum;
};

describe("SelectLanguage", () => {
  test("offers every configured locale, display name or not", () => {
    expect(offered(<SelectLanguage />)).toEqual(["en", "ko", "ja"]);
  });

  test("drops a requested locale the app never configured", () => {
    expect(offered(<SelectLanguage languages={["en", "fr"]} />)).toEqual(["en"]);
  });
});

describe("the languages of SelectLanguage", () => {
  afterEach(() => {
    process.env.AKAN_PUBLIC_LOCALES = "en,ko,ja";
  });
  const namesOf = (locales: string) => {
    process.env.AKAN_PUBLIC_LOCALES = locales;
    const { container, unmount } = mount(<SelectLanguage />);
    act(() => container.querySelector("button")?.click());
    const names = [...document.querySelectorAll<HTMLElement>("li [lang]")].map((name) => [name.lang, name.textContent]);
    unmount();
    return names;
  };

  test("are each called by their own name, with a capital where the script has them", () => {
    expect(namesOf("en,zhChs,zhCht,de,pl,es,ru,ka,pt-BR")).toEqual([
      ["en", "English"],
      ["zh-Hans", "简体中文"],
      ["zh-Hant", "繁體中文"],
      ["de", "Deutsch"],
      ["pl", "Polski"],
      ["es", "Español"],
      ["ru", "Русский"],
      ["ka", "ქართული"],
      ["pt-BR", "Português (Brasil)"],
    ]);
  });

  test("are listed by their code where nobody has a name for it", () => {
    expect(namesOf("en,xx,not_a-locale-")).toEqual([
      ["en", "English"],
      ["xx", "xx"],
      ["not-a-locale-", "not_a-locale-"],
    ]);
  });

  test("keep the server's name where the browser would write another", async () => {
    process.env.AKAN_PUBLIC_LOCALES = "en,ms";
    registerPage("ms");
    const named = spyOn(Intl.DisplayNames.prototype, "of").mockReturnValue("Bahasa Melayu");
    const container = document.createElement("div");
    container.innerHTML = renderToString(<SelectLanguage />);
    document.body.append(container);
    const shown = () => container.querySelector("[lang=ms]")?.textContent;
    expect(shown()).toBe("Bahasa Melayu");
    named.mockReturnValue("Melayu");
    const errors: unknown[] = [];
    const root = await act(async () =>
      hydrateRoot(container, <SelectLanguage />, { onRecoverableError: (error) => errors.push(error) }),
    );
    expect([shown(), errors]).toEqual(["Bahasa Melayu", []]);
    act(() => root.unmount());
    container.remove();
    named.mockRestore();
    registerPage("en");
  });
});
