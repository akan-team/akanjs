import { type WidgetTemplate, w, widget } from "../../plugins/widget/src/index.ts";

const order: WidgetTemplate = {
  default: w.vstack(
    [
      w.hstack([w.symbol("bicycle", { color: "accent" }), w.text("{{title}}", { font: "headline" })], { spacing: 6 }),
      w.text("{{status}}", { font: "caption", color: "secondary" }),
      w.progress("progress"),
      w.timer("eta", { font: "title2", weight: "bold" }),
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
    data: { title: "Order #42", ...s, eta: Date.now() + s.minutes * 60_000 },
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
