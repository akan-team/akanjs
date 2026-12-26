import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { byRole, l, mount, nameOf, setTestEnv } from "../testHelpers.fixture";

let Field: typeof import("./index").Field;
let Input: typeof import("../Input").Input;

beforeAll(async () => {
  setTestEnv("fieldinputtest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map() },
    msg: { warning: () => undefined },
  } as never);
  ({ Field } = await import("./index"));
  ({ Input } = await import("../Input"));
});

const noop = () => undefined;
const attrsOf = (node: ReactNode, ...names: string[]) => {
  const { container, unmount } = mount(node);
  const controls = [...container.querySelectorAll("input, textarea")];
  const attrs = controls.map((control) => names.map((name) => control.getAttribute(name)));
  unmount();
  return attrs;
};

describe("what a field tells the browser of itself", () => {
  test("the keypad for a number, unless it takes negative ones: an iPhone's has no minus", () => {
    const mode = (node: ReactNode) => attrsOf(node, "inputmode").flat();
    expect(mode(<Field.Number value={1} min={0} onChange={noop} />)).toEqual(["decimal"]);
    expect(mode(<Input.Number value={1} min="0" onChange={noop} />)).toEqual(["decimal"]);
    expect(mode(<Field.Number value={1} onChange={noop} />)).toEqual([null]);
    expect(mode(<Field.Number value={1} min={-5} onChange={noop} />)).toEqual([null]);
    expect(mode(<Field.Number value={1} min={0} inputMode="numeric" onChange={noop} />)).toEqual(["numeric"]);
    expect(mode(<Field.DoubleNumber value={[1, 2]} min={[0, -1]} onChange={noop} />)).toEqual(["decimal", null]);
  });

  test("what an e-mail and a phone field are filled in with, and what the app says of any other", () => {
    expect(attrsOf(<Field.Email value="" onChange={noop} />, "type", "autocomplete")).toEqual([["email", "email"]]);
    expect(attrsOf(<Field.Phone value="" onChange={noop} />, "type", "autocomplete")).toEqual([["tel", "tel"]]);
    expect(attrsOf(<Field.Email value="" autoComplete="off" onChange={noop} />, "autocomplete")).toEqual([["off"]]);
    const names = ["autocomplete", "name", "inputmode", "enterkeyhint"];
    const said = { autoComplete: "one-time-code", name: "code", inputMode: "numeric", enterKeyHint: "done" } as const;
    for (const field of [
      <Field.Text key="text" value="" onChange={noop} {...said} />,
      <Field.TextArea key="area" value="" onChange={noop} {...said} />,
      <Field.Number key="number" value={null} onChange={noop} {...said} />,
    ])
      expect(attrsOf(field, ...names)).toEqual([["one-time-code", "code", "numeric", "done"]]);
    expect(
      attrsOf(<Field.Date nullable value={null} autoComplete="bday" name="birthday" onChange={noop} />, ...names),
    ).toEqual([["bday", "birthday", null, null]]);
    expect(
      attrsOf(<Field.Password value="" showConfirm autoComplete="new-password" onChange={noop} />, "autocomplete"),
    ).toEqual([["new-password"], ["new-password"]]);
  });
});

describe("a field's label", () => {
  test("is the label of its one control, so a press on it goes there", () => {
    const { container, unmount } = mount(
      <>
        <Field.Text label="name" value="" onChange={noop} />
        <Field.Email label="email" value="" onChange={noop} />
        <Field.Phone label="phone" value="" onChange={noop} />
        <Field.Password label="password" value="" onChange={noop} />
        <Field.TextArea label="memo" value="" onChange={noop} />
        <Field.Number label="price" value={null} onChange={noop} />
        <Field.Date label="day" nullable value={null} onChange={noop} />
      </>,
    );
    const labels = [...container.querySelectorAll("label")];
    expect(labels.map((label) => label.textContent)).toEqual([
      "Name",
      "Email",
      "Phone",
      "Password",
      "Memo",
      "Price",
      "Day",
    ]);
    for (const label of labels) {
      const control = document.getElementById(label.htmlFor);
      expect(control && nameOf(control)).toBe(label.textContent);
    }
    unmount();
  });

  test("shows its help at a press where a button takes no focus, and hides it at the next one or one beside", () => {
    const { container, unmount } = mount(
      <Field.Text label="code" desc="Six letters from the back of the card" value="" onChange={noop} />,
    );
    const help = byRole("button", "base.help", container);
    const bubble = () => document.querySelector('[role="tooltip"]')?.textContent ?? null;
    const down = (target: Element) =>
      act(() => void target.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", bubbles: true })));
    const tap = () => {
      down(help);
      act(() => help.click());
    };
    tap();
    expect(bubble()).toBe("Six letters from the back of the card");
    tap();
    expect(bubble()).toBeNull();
    tap();
    down(document.body);
    expect(bubble()).toBeNull();
    tap();
    expect(bubble()).not.toBeNull();
    unmount();
  });
});
