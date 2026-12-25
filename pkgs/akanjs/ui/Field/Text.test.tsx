import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { l, mount, setTestEnv } from "../testHelpers.fixture";

let Field: typeof import("./index").Field;

beforeAll(async () => {
  setTestEnv("fieldtexttest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: "en", l }),
    fetch: { sortKeyMap: new Map() },
  } as never);
  ({ Field } = await import("./index"));
});

const control = (node: ReactNode) => {
  const { container, unmount } = mount(node);
  const el = container.querySelector("input, textarea");
  if (!el) throw new Error("no control rendered");
  return { container, el, unmount };
};

const blurThroughFiber = (el: Element) => {
  const key = Object.keys(el).find((name) => name.startsWith("__reactProps$"));
  const props = (el as unknown as { [key: string]: { onBlur?: (event: object) => void } })[key ?? ""];
  act(() => props.onBlur?.({}));
};

const noop = () => undefined;

describe("Field text inputs", () => {
  test("all five take inputStyleType", () => {
    const fields = [
      <Field.Text key="text" value="ab" onChange={noop} inputStyleType="underline" />,
      <Field.TextArea key="area" value="ab" onChange={noop} inputStyleType="underline" />,
      <Field.Email key="email" value="a@b.co" onChange={noop} inputStyleType="underline" />,
      <Field.Phone key="phone" value="010-1234-5678" onChange={noop} inputStyleType="underline" />,
      <Field.Password key="password" value="password1" onChange={noop} inputStyleType="underline" />,
    ];
    for (const field of fields) {
      const { el, unmount } = control(field);
      expect(el.className).toContain("border-b");
      expect(el.className).toContain("rounded-none");
      unmount();
    }
  });

  test("each keeps its own length defaults", () => {
    const tooLong = (node: ReactNode) => {
      const { container, el, unmount } = control(node);
      blurThroughFiber(el);
      const text = container.textContent ?? "";
      unmount();
      return text.includes("base.textTooLongError");
    };
    expect(tooLong(<Field.Text value={"a".repeat(201)} onChange={noop} />)).toBe(true);
    expect(tooLong(<Field.Text value={"a".repeat(200)} onChange={noop} />)).toBe(false);
    expect(tooLong(<Field.TextArea value={"a".repeat(1000)} onChange={noop} />)).toBe(false);
    expect(tooLong(<Field.TextArea value={"a".repeat(1001)} onChange={noop} />)).toBe(true);
    expect(tooLong(<Field.Password value={"a".repeat(21)} onChange={noop} />)).toBe(true);
  });

  test("an empty optional field is drawn neither valid nor wrong", () => {
    const fields = [
      <Field.TextArea key="area" nullable value="" onChange={noop} />,
      <Field.TextArea key="short" nullable minlength={2} value={null} onChange={noop} />,
      <Field.Email key="email" nullable value="" onChange={noop} />,
      <Field.Password key="password" nullable value="" onChange={noop} />,
    ];
    for (const field of fields) {
      const { el, unmount } = control(field);
      expect(el.className).not.toMatch(/border-(success|destructive|warning)/);
      unmount();
    }
  });

  test("Phone refuses a non-number first, then honours minlength", () => {
    const message = (node: ReactNode) => {
      const { container, el, unmount } = control(node);
      blurThroughFiber(el);
      const text = container.textContent ?? "";
      unmount();
      return text;
    };
    expect(message(<Field.Phone value="123" onChange={noop} minlength={20} />)).toBe("base.phoneInvalidError");
    expect(message(<Field.Phone value="010-1234-5678" onChange={noop} minlength={20} />)).toBe(
      "base.textTooShortError",
    );
    expect(message(<Field.Phone value="010-1234-5678" onChange={noop} />)).toBe("");
  });

  test("Phone caps typing at maxlength and Password draws its confirm input beside the first", () => {
    const phone = control(<Field.Phone value="" onChange={noop} />);
    expect(phone.el.getAttribute("maxlength")).toBe("13");
    phone.unmount();

    const password = control(
      <Field.Password value="password1" onChange={noop} showConfirm confirmValue="other" onChangeConfirm={noop} />,
    );
    const inputs = [...password.container.querySelectorAll("input")];
    expect(inputs).toHaveLength(2);
    expect(inputs[0].parentElement?.parentElement?.parentElement).toBe(
      inputs[1].parentElement?.parentElement?.parentElement ?? null,
    );
    blurThroughFiber(inputs[1]);
    expect(password.container.textContent).toContain("base.passwordNotMatchError");
    password.unmount();
  });

  test("a label and its optional mark come from the shared shell", () => {
    const { container, unmount } = mount(<Field.Text label="title" nullable value="" onChange={noop} />);
    expect(container.firstElementChild?.className).toContain("flex flex-col");
    expect(container.textContent).toContain("Title");
    expect(container.textContent).toContain("(optional)");
    unmount();
  });
});
