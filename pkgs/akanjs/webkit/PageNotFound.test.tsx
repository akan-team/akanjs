import "../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { mount, setTestEnv } from "../ui/testHelpers.fixture";

let PageNotFound: typeof import("./PageNotFound").PageNotFound;
let RenderFailure: typeof import("./RenderFailure").RenderFailure;

beforeAll(async () => {
  setTestEnv("pagenotfoundtest");
  process.env.AKAN_PUBLIC_LOCALES = "en,ko";
  process.env.AKAN_PUBLIC_DEFAULT_LOCALE = "ko";
  ({ PageNotFound } = await import("./PageNotFound"));
  ({ RenderFailure } = await import("./RenderFailure"));
  const { Translator } = await import("akanjs/client");
  Translator.seed("en", {
    base: { pageNotFound: { t: "This page does not exist." }, goBack: { t: "Go back" }, retry: { t: "Try again" } },
  } as never);
});

describe("the screens a CSR app draws in place of a page", () => {
  test("speak the language of the page's path, not the default locale whose texts the app never loaded", () => {
    (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL(
      "http://localhost/en/ko/cloud",
    );

    const notFound = mount(<PageNotFound pathname="/en/ko/cloud" />);
    expect(notFound.container.textContent).toContain("This page does not exist.");
    expect(notFound.container.textContent).toContain("Go back");
    notFound.unmount();

    const failure = mount(<RenderFailure error={new Error("boom")} onRetry={() => undefined} />);
    expect(failure.container.textContent).toContain("Try again");
    failure.unmount();
  });
});
