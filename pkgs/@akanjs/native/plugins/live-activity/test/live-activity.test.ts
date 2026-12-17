import { afterEach, describe, expect, test } from "bun:test";
import { pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { isAkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import { w } from "../../widget/src/template.ts";
import manifest from "../native-plugin.json";
import { ACTIVITY_DATA_BYTES, type ActivityTemplate, activityTemplateProblems, liveActivity } from "../src/index.ts";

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

const delivery: ActivityTemplate = {
  lockScreen: w.vstack([w.text("{{title}}", { font: "headline" }), w.progress("progress")], { align: "leading" }),
  compactLeading: w.symbol("bicycle", { color: "accent" }),
  compactTrailing: w.timer("eta"),
  minimal: w.gauge("progress", { style: "circular" }),
  expandedBottom: w.text("{{status}}"),
  tint: "accent",
  url: "app://order/{{id}}",
  android: { title: "{{title}}", text: "{{status}}", progress: "progress", chip: "{{minutes}} min", timer: "eta" },
};

describe("activityTemplateProblems", () => {
  test("requires lockScreen and names a slot or field that is not one", () => {
    expect(activityTemplateProblems(delivery)).toEqual([]);
    expect(
      activityTemplateProblems({ compact: w.text("x"), tint: "blue", minimal: { type: "box" } } as unknown),
    ).toEqual([
      "template.compact is not an activity slot (lockScreen, compactLeading, compactTrailing, minimal, expandedLeading, expandedTrailing, expandedCenter, expandedBottom)",
      'template.tint: "blue" is not a color (primary, secondary, tertiary, accent, success, warning, danger, background or "#rrggbb" / "#rrggbbaa")',
      'template.minimal.type: "box" is not a node type (vstack, hstack, zstack, spacer, text, symbol, image, progress, gauge, timer, date, button)',
      "template.lockScreen is required",
    ]);
    expect(
      activityTemplateProblems({ lockScreen: w.text("x"), android: { text: 1, progress: true, icon: "x" } } as unknown),
    ).toEqual([
      "template.android.text must be a string",
      "template.android.progress must be a number or a data path",
      "template.android.icon is not a field (title, text, chip, progress, total, timer)",
      "template.android.title is required",
    ]);
  });
});

describe("live-activity plugin", () => {
  test("is native on iOS and Android only", () => {
    const plugin = { manifest, dir: "" } as unknown as Parameters<typeof pluginDecls>[0][number];
    for (const platform of ["ios", "android"] as const)
      expect(pluginDecls([plugin], platform)["live-activity"]).toEqual({
        methods: ["setTemplate", "getStatus", "start", "update", "end", "list"],
        events: ["pushToken", "pushToStartToken", "state", "started"],
      });
    for (const platform of ["macos", "windows", "linux"] as const)
      expect(pluginDecls([plugin], platform)["live-activity"]).toBeUndefined();
  });

  test("checks the template and the data size before the native call", async () => {
    const calls: unknown[] = [];
    host = installMockHost({
      platform: "ios",
      plugins: {
        "live-activity": {
          methods: {
            setTemplate: (args: unknown) => void calls.push(["setTemplate", args]),
            start: (args: unknown) => {
              calls.push(["start", args]);
              return { id: "A1" };
            },
            update: (args: unknown) => void calls.push(["update", args]),
            end: (args: unknown) => void calls.push(["end", args]),
          },
        },
      },
    });
    await liveActivity.setTemplate({ kind: "delivery", template: delivery });
    expect(await liveActivity.start({ kind: "delivery", data: { title: "Order #42" }, push: true })).toEqual({
      id: "A1",
    });
    await liveActivity.update({ id: "A1", data: { title: "Order #42", progress: 0.5 } });
    await liveActivity.end({ id: "A1", dismissal: "immediate" });
    const big = { x: "y".repeat(ACTIVITY_DATA_BYTES) };
    for (const refused of [
      liveActivity.setTemplate({ kind: "delivery", template: { minimal: w.text("x") } as unknown as ActivityTemplate }),
      liveActivity.start({ kind: "delivery", data: big }),
      liveActivity.update({ id: "A1", data: big }),
      liveActivity.update({ id: "A1", data: { quotes: '"'.repeat(1400) } }),
      liveActivity.end({ id: "A1", data: big }),
    ])
      expect(isAkanNativeError(await rejection(refused), "INVALID_ARGS")).toBe(true);
    expect(calls).toEqual([
      ["setTemplate", { kind: "delivery", template: delivery }],
      ["start", { kind: "delivery", data: { title: "Order #42" }, push: true }],
      ["update", { id: "A1", data: { title: "Order #42", progress: 0.5 } }],
      ["end", { id: "A1", dismissal: "immediate" }],
    ]);
  });

  test("is UNSUPPORTED where no host provides it", async () => {
    host = installMockHost({ platform: "macos", plugins: {} });
    expect(liveActivity.isSupported("start")).toBe(false);
    const refused = await rejection(liveActivity.start({ kind: "delivery", data: {} }));
    expect(isAkanNativeError(refused, "UNSUPPORTED")).toBe(true);
  });
});
