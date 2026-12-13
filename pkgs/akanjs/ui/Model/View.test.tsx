import { describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server.browser";
import { type AkanUiOverrides, UiOverrideProvider } from "../UiOverride";
import View from "./View";

process.env.AKAN_PUBLIC_APP_NAME ??= "test";
process.env.AKAN_PUBLIC_REPO_NAME ??= "akanjs";
process.env.AKAN_PUBLIC_SERVE_DOMAIN ??= "akanjs.com";
process.env.AKAN_PUBLIC_OPERATION_MODE ??= "local";

const renderToText = async (node: ReactNode) => new Response(await renderToReadableStream(node)).text();

const BrandEmpty: AkanUiOverrides["Empty"] = () => <div data-slot="brand-empty" />;
const BrandSpin: AkanUiOverrides["LoadingSpin"] = () => <div data-slot="brand-spin" />;
const overrides = { Empty: BrandEmpty, LoadingSpin: BrandSpin };
const render = (model: { id: string; title: string }) => <p>{model.title}</p>;

describe("Model.View", () => {
  test("a missing model draws the app's Empty, with no text of its own", async () => {
    const html = await renderToText(
      <UiOverrideProvider value={overrides}>
        <View model={null} modelLoading={false} render={render} />
      </UiOverrideProvider>,
    );
    expect(html).toContain('data-slot="brand-empty"');
    expect(html).not.toContain(">Empty<");
  });

  test("a loading model draws the app's Loading.Spin, with no text of its own", async () => {
    const html = await renderToText(
      <UiOverrideProvider value={overrides}>
        <View model={null} render={render} />
      </UiOverrideProvider>,
    );
    expect(html).toContain('data-slot="brand-spin"');
    expect(html).not.toContain("Loading");
  });

  test("empty and loading props still win, and null draws nothing", async () => {
    const own = await renderToText(
      <UiOverrideProvider value={overrides}>
        <View model={null} modelLoading={false} render={render} empty={() => <i>none</i>} />
        <View model={null} render={render} loading={null} loadingWrapper={null} />
      </UiOverrideProvider>,
    );
    expect(own).toBe("<i>none</i>");
  });

  test("a loaded model draws render", async () => {
    const html = await renderToText(<View model={{ id: "a", title: "Ada" }} modelLoading={false} render={render} />);
    expect(html).toBe("<p>Ada</p>");
  });
});
