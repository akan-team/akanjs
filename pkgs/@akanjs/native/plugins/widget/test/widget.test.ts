import { afterEach, describe, expect, test } from "bun:test";
import { pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { isAkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import manifest from "../native-plugin.json";
import { WIDGET_LIMITS, type WidgetTemplate, w, widget, widgetTemplateProblems } from "../src/index.ts";

let host: MockHost | null = null;

afterEach(() => {
  host?.uninstall();
  host = null;
});

const rejection = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e,
  );

const order: WidgetTemplate = {
  default: w.vstack(
    [
      w.hstack([
        w.image("logo", { frame: { width: 20, height: 20 } }),
        w.symbol("bicycle", { color: "accent" }),
        w.text("{{title}}", { font: "headline" }),
      ]),
      w.progress("progress", { total: 1 }),
      w.timer("eta", { weight: "bold" }),
      w.spacer(),
      w.button("done", [w.symbol("checkmark"), w.text("Done")], { toggle: "done", spacing: 4 }),
      w.date("eta", { style: "relative" }),
    ],
    { align: "leading", spacing: 4, frame: { maxWidth: "infinity" } },
  ),
  circular: w.gauge("progress", { label: "{{minutes}}", style: "circular" }),
  inline: w.text("{{title}}"),
  background: "#112233",
  url: "app://order/{{id}}",
};

describe("widgetTemplateProblems", () => {
  test("a template built with the shorthands has none", () => {
    expect(widgetTemplateProblems(order)).toEqual([]);
  });

  test("names the field of each problem", () => {
    expect(
      widgetTemplateProblems({
        default: {
          type: "vstack",
          children: [{ type: "box" }, { type: "text" }, { type: "text", text: "a", color: "red" }],
        },
        huge: { type: "spacer" },
        background: "blue",
      }),
    ).toEqual([
      'template.default.children[0].type: "box" is not a node type (vstack, hstack, zstack, spacer, text, symbol, image, progress, gauge, timer, date, button)',
      "template.default.children[1].text is required in a text node",
      'template.default.children[2].color: "red" is not a color (primary, secondary, tertiary, accent, success, warning, danger, background or "#rrggbb" / "#rrggbbaa")',
      "template.huge is not a widget size (default, small, medium, large, circular, rectangular, inline)",
      'template.background: "blue" is not a color (primary, secondary, tertiary, accent, success, warning, danger, background or "#rrggbb" / "#rrggbbaa")',
    ]);
  });

  test("a button needs its action and label", () => {
    expect(widgetTemplateProblems({ default: w.text("a", { lineLimit: 1.5 }) })).toEqual([
      "template.default.lineLimit must be a whole number",
    ]);
    expect(widgetTemplateProblems({ default: { type: "button", toggle: 1 } })).toEqual([
      "template.default.toggle must be a string",
      "template.default.action is required in a button node",
      "template.default.children is required in a button node",
    ]);
  });

  test("requires default, refuses fields of other nodes, enums and frames", () => {
    expect(widgetTemplateProblems({ small: { type: "spacer" } })).toEqual(["template.default is required"]);
    expect(widgetTemplateProblems(null)).toEqual(["template must be an object with a default node"]);
    expect(
      widgetTemplateProblems({
        default: { type: "spacer", font: "body" },
        small: { type: "text", text: "x", font: "huge", frame: { maxWidth: "wide" } },
        medium: { type: "gauge", value: "p", style: "round" },
      }),
    ).toEqual([
      "template.default.font is not a field of a spacer node",
      "template.small.font must be one of largeTitle, title, title2, title3, headline, subheadline, body, callout, footnote, caption, caption2",
      'template.small.frame.maxWidth must be a number or "infinity"',
      "template.medium.style must be one of circular, circularCapacity, linear",
    ]);
  });

  test("caps depth, node count and size", () => {
    let deep: unknown = { type: "spacer" };
    for (let i = 0; i < WIDGET_LIMITS.depth + 1; i++) deep = { type: "vstack", children: [deep] };
    expect(widgetTemplateProblems({ default: deep }).some((p) => p.includes("nested deeper than"))).toBe(true);
    const many = { type: "vstack", children: Array.from({ length: WIDGET_LIMITS.nodes }, () => ({ type: "spacer" })) };
    expect(widgetTemplateProblems({ default: many })).toEqual([
      `template has ${WIDGET_LIMITS.nodes + 1} nodes, more than ${WIDGET_LIMITS.nodes}`,
    ]);
    const big = { default: { type: "text", text: "x".repeat(WIDGET_LIMITS.bytes) } };
    expect(widgetTemplateProblems(big)[0]).toMatch(/^template is \d+ bytes, more than 65536 as JSON$/);
  });
});

describe("widget plugin", () => {
  test("is native on iOS and Android only", () => {
    const plugin = { manifest, dir: "" } as unknown as Parameters<typeof pluginDecls>[0][number];
    for (const platform of ["ios", "android"] as const)
      expect(pluginDecls([plugin], platform).widget).toEqual({
        methods: ["setTemplate", "setData", "reload", "getInstalled", "requestPin", "setControl"],
        events: ["action"],
      });
    for (const platform of ["macos", "windows", "linux"] as const)
      expect(pluginDecls([plugin], platform).widget).toBeUndefined();
  });

  test("checks a template before the native call and passes a good one through", async () => {
    const calls: unknown[] = [];
    host = installMockHost({
      platform: "ios",
      plugins: {
        widget: {
          methods: {
            setTemplate: (args: unknown) => void calls.push(["setTemplate", args]),
            setData: (args: unknown) => void calls.push(["setData", args]),
            reload: (args: unknown) => void calls.push(["reload", args]),
            getInstalled: () => ({ widgets: [{ kind: "order", family: "small" }] }),
          },
        },
      },
    });
    await widget.setTemplate({ kind: "order", template: order });
    await widget.setData({ kind: "order", data: { title: "Order #42" } });
    await widget.reload();
    expect(await widget.getInstalled()).toEqual({ widgets: [{ kind: "order", family: "small" }] });
    const bad = await rejection(
      widget.setTemplate({ kind: "order", template: { default: { type: "box" } } as unknown as WidgetTemplate }),
    );
    expect(isAkanNativeError(bad, "INVALID_ARGS")).toBe(true);
    const tooMuch = await rejection(widget.setData({ kind: "order", data: { x: "y".repeat(WIDGET_LIMITS.bytes) } }));
    expect(isAkanNativeError(tooMuch, "INVALID_ARGS")).toBe(true);
    expect(calls).toEqual([
      ["setTemplate", { kind: "order", template: order }],
      ["setData", { kind: "order", data: { title: "Order #42" } }],
      ["reload", {}],
    ]);
    expect(widget.isSupported("setTemplate")).toBe(true);
  });

  test("is UNSUPPORTED where no host provides it", async () => {
    host = installMockHost({ platform: "macos", plugins: {} });
    expect(widget.isSupported("setData")).toBe(false);
    expect(isAkanNativeError(await rejection(widget.setData({ kind: "order", data: {} })), "UNSUPPORTED")).toBe(true);
  });
});
