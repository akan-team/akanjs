import { type ActivityTemplate, liveActivity } from "../../plugins/live-activity/src/index.ts";
import { type WidgetTemplate, w, widget } from "../../plugins/widget/src/index.ts";

const order: WidgetTemplate = {
  default: w.vstack(
    [
      w.hstack([w.symbol("bicycle", { color: "accent" }), w.text("{{title}}", { font: "headline" })], { spacing: 6 }),
      w.text("{{status}}", { font: "caption", color: "secondary" }),
      w.progress("progress"),
      w.timer("eta", { font: "title2", weight: "bold" }),
      w.button("confirm", [w.symbol("checkmark.circle"), w.text("{{confirmLabel}}", { font: "caption" })], {
        toggle: "confirmed",
      }),
      w.text("Confirmed", { when: "confirmed", color: "success", font: "caption" }),
    ],
    { align: "leading", spacing: 6 },
  ),
  circular: w.gauge("progress", { label: "{{minutes}}" }),
  rectangular: w.vstack([w.text("{{title}}", { font: "headline" }), w.text("{{status}}"), w.progress("progress")], {
    align: "leading",
    spacing: 2,
  }),
  inline: w.text("{{title}} · {{minutes}} min"),
  url: "akanwidgets://order/42",
};

const delivery: ActivityTemplate = {
  lockScreen: w.hstack(
    [
      w.vstack([w.text("{{title}}", { font: "headline" }), w.text("{{status}}", { color: "secondary" })], {
        align: "leading",
        spacing: 2,
      }),
      w.spacer(),
      w.timer("eta", { font: "title2", weight: "bold", frame: { width: 80 }, align: "trailing" }),
    ],
    { spacing: 8 },
  ),
  compactLeading: w.symbol("bicycle", { color: "accent" }),
  compactTrailing: w.timer("eta", { frame: { width: 44 }, weight: "semibold" }),
  minimal: w.gauge("progress", { style: "circularCapacity" }),
  expandedLeading: w.symbol("bicycle", { color: "accent", font: "title" }),
  expandedTrailing: w.timer("eta", { font: "title3", weight: "bold", frame: { width: 70 } }),
  expandedCenter: w.text("{{title}}", { font: "headline" }),
  expandedBottom: w.progress("progress"),
  tint: "accent",
  url: "akanwidgets://order/42",
  android: { title: "{{title}}", text: "{{status}}", progress: "progress", chip: "{{minutes}} min", timer: "eta" },
};

const steps = [
  { status: "Preparing", progress: 0.2, minutes: 12 },
  { status: "On the way", progress: 0.7, minutes: 5 },
  { status: "Delivered", progress: 1, minutes: 0 },
];
let step = 0;
const out = document.getElementById("out") as HTMLPreElement;
const report = (line: string) => {
  out.textContent += `${line}\n`;
  console.info(`[widgets] ${line}`);
};

const push = async () => {
  const s = steps[step % steps.length]!;
  await widget.setData({
    kind: "order",
    data: { title: "Order #42", ...s, eta: Date.now() + s.minutes * 60_000, confirmLabel: "Confirm" },
  });
  report(`data: ${s.status}`);
};

const start = async () => {
  try {
    await widget.setTemplate({ kind: "order", template: order });
    report("template stored");
    await push();
    const rejected = await widget.setTemplate({ kind: "nope", template: order }).then(
      () => "resolved",
      (e: { code?: string }) => e.code,
    );
    report(`unknown kind: ${rejected}`);
    const bad = await widget
      .setTemplate({ kind: "order", template: { default: { type: "box" } } as unknown as WidgetTemplate })
      .then(
        () => "resolved",
        (e: { code?: string; message?: string }) => `${e.code} ${e.message}`,
      );
    report(`bad template: ${bad}`);
    const { widgets } = await widget.getInstalled();
    report(`installed: ${JSON.stringify(widgets)}`);
    liveActivity.listen("state", (e) => report(`activity state: ${e.state}`));
    report(`activity status: ${JSON.stringify(await liveActivity.getStatus())}`);
    await liveActivity.setTemplate({ kind: "delivery", template: delivery });
    for (const old of (await liveActivity.list()).activities)
      if (old.state === "active") await liveActivity.end({ id: old.id, dismissal: "immediate" });
    const s = steps[1]!;
    const { id } = await liveActivity.start({
      kind: "delivery",
      data: { title: "Order #42", ...s, eta: Date.now() + s.minutes * 60_000 },
    });
    report(`activity started: ${id.length > 0}`);
    await liveActivity.update({
      id,
      data: { title: "Order #42", ...s, status: "Around the corner", eta: Date.now() + 4 * 60_000 },
    });
    const listed = (await liveActivity.list()).activities;
    report(`activities: ${listed.map((a) => `${a.kind}/${a.state}/${a.data.status}`).join(", ")}`);
    const wrongKind = await liveActivity.start({ kind: "nope", data: {} }).then(
      () => "resolved",
      (e: { code?: string }) => e.code,
    );
    report(`activity unknown kind: ${wrongKind}`);
    const pin = await widget.requestPin({ kind: "order" }).then(
      (r) => `requested ${r.requested}`,
      (e: { code?: string }) => e.code,
    );
    report(`pin: ${pin}`);
    widget.listen("action", (e) => report(`action: ${e.kind}/${e.action}${e.on === undefined ? "" : `/${e.on}`}`));
    const control = await widget.setControl({ id: "light", on: true }).then(
      () => "set",
      (e: { code?: string }) => e.code,
    );
    report(`control: ${control}`);
    report("WIDGETS_SELFTEST_DONE");
  } catch (error) {
    report(`error: ${(error as Error).message}`);
  }
};

document.getElementById("advance")?.addEventListener("click", () => {
  step += 1;
  void push();
});
void start();
