import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { act, type ReactNode, useState } from "react";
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
    expect(tooLong(<Field.Password value={"a".repeat(128)} onChange={noop} />)).toBe(false);
    expect(tooLong(<Field.Password value={"a".repeat(129)} onChange={noop} />)).toBe(true);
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
    expect(message(<Field.Phone value="+44 (0)20 7946 0958" onChange={noop} />)).toBe("");
  });

  test("Phone caps typing at maxlength and Password draws its confirm input beside the first", () => {
    const phone = control(<Field.Phone value="" onChange={noop} />);
    expect(phone.el.getAttribute("maxlength")).toBe("24");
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

  describe("Phone, as a person or the browser writes in it", () => {
    const PhoneForm = ({ start, maxlength }: { start: string; maxlength?: number }) => {
      const [phone, setPhone] = useState(start);
      return <Field.Phone value={phone} onChange={setPhone} maxlength={maxlength} />;
    };
    const open = (start = "", maxlength?: number) => {
      const { container, unmount } = mount(<PhoneForm start={start} maxlength={maxlength} />);
      const input = container.querySelector("input");
      if (!input) throw new Error("no control rendered");
      input.focus();
      const write = (text: string, caret = text.length) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
        input.setSelectionRange(caret, caret);
        //? React listens for `input` only where the document has `oninput`; happy-dom's has none, so it reads at a key up.
        act(() => {
          for (const type of ["input", "keyup"]) input.dispatchEvent(new Event(type, { bubbles: true }));
        });
      };
      const paste = (text: string) => {
        const event = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), {
          clipboardData: { getData: () => text },
        });
        act(() => void input.dispatchEvent(event));
        return event.defaultPrevented;
      };
      const shown = () => {
        blurThroughFiber(input);
        return [input.value, container.querySelector('[aria-live="polite"]')?.textContent];
      };
      return { input, write, paste, shown, unmount };
    };

    test("takes a mobile number the browser fills in whole", () => {
      for (const filled of ["010-1234-5678", "01012345678", "+821012345678", "+82 10-1234-5678"]) {
        const { write, shown, unmount } = open();
        write(filled);
        expect([filled, ...shown()]).toEqual([filled, "010-1234-5678", ""]);
        unmount();
      }
    });

    test("takes a pasted number the browser would cut at the field's length, and leaves other pastes to the browser", () => {
      const { input, paste, shown, unmount } = open("", 13);
      expect(paste("+82 10-1234-5678")).toBe(true);
      expect(shown()).toEqual(["010-1234-5678", ""]);
      expect(paste("+82 10-1234-5678")).toBe(false);
      input.setSelectionRange(0, input.value.length);
      expect(paste("+82 10-9876-5432")).toBe(true);
      expect(shown()).toEqual(["010-9876-5432", ""]);
      input.setSelectionRange(0, input.value.length);
      for (const other of ["01011112222", "+44 20 7946 0958 ext 12", "not a number at all"])
        expect(paste(other)).toBe(false);
      expect(input.value).toBe("010-9876-5432");
      unmount();
    });

    test("keeps the caret behind the digit just typed when the dashes move", () => {
      const cases = [
        { from: "010-123-4567", write: "010-123-49567", caret: 10, value: "010-1234-9567", at: 10 },
        { from: "010-123-4567", write: "0190-123-4567", caret: 3, value: "019-0123-4567", at: 3 },
        { from: "010-123-4567", write: "010-123-45678", caret: 13, value: "010-1234-5678", at: 13 },
        { from: "0101234-5678", write: "01012345678", caret: 7, value: "010-1234-5678", at: 8 },
        { from: "010-1234-5678", write: "010-1234-567", caret: 8, value: "010-1234-567", at: 8 },
        { from: "", write: "+821012345678", caret: 13, value: "010-1234-5678", at: 13 },
      ];
      for (const { from, write: text, caret, value, at } of cases) {
        const { input, write, unmount } = open(from);
        write(text, caret);
        expect({ from, text, value: input.value, at: input.selectionStart }).toEqual({ from, text, value, at });
        unmount();
      }
    });
  });

  test("a label and its optional mark come from the shared shell", () => {
    const { container, unmount } = mount(<Field.Text label="title" nullable value="" onChange={noop} />);
    expect(container.firstElementChild?.className).toContain("flex flex-col");
    expect(container.textContent).toContain("Title");
    expect(container.textContent).toContain("base.optional");
    unmount();
  });
});
