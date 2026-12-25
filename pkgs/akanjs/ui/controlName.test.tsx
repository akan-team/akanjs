import "../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import type { AkanUiOverrides } from "akanjs/ui";
import { act, type ReactNode, useState } from "react";
import { allByRole, byRole, descriptionOf, mount, nameOf, pressKey, setTestEnv } from "./testHelpers.fixture";

let lang: "en" | "ko" = "en";
let Field: typeof import("./Field").Field;
let Input: typeof import("./Input").Input;
let Switch: typeof import("./Switch").Switch;
let Radio: typeof import("./Radio").Radio;
let Select: typeof import("./Select").Select;
let ToggleSelect: typeof import("./ToggleSelect").ToggleSelect;
let DatePicker: typeof import("./DatePicker").DatePicker;
let UiOverrideProvider: typeof import("./UiOverride").UiOverrideProvider;
let dayjs: typeof import("akanjs/base").dayjs;

beforeAll(async () => {
  setTestEnv("controlnametest");
  const { registerClientRuntime } = await import("akanjs/client");
  const { translate } = await import("akanjs/dictionary");
  const l = Object.assign(
    (key: string, param: Record<string, unknown> = {}) =>
      lang === "ko" ? translate("ko", key as "base.newTag") : [key, ...Object.values(param)].join(" "),
    {
      _: (key: string) => key,
      trans: (text: { en: string; ko: string }) => text[lang],
    },
  );
  registerClientRuntime({
    usePage: () => ({ path: "/", lang, l }),
    msg: { warning: () => undefined },
    fetch: { sortKeyMap: new Map() },
  } as never);
  ({ dayjs } = await import("akanjs/base"));
  ({ Field } = await import("./Field"));
  ({ Input } = await import("./Input"));
  ({ Switch } = await import("./Switch"));
  ({ Radio } = await import("./Radio"));
  ({ Select } = await import("./Select"));
  ({ ToggleSelect } = await import("./ToggleSelect"));
  ({ DatePicker } = await import("./DatePicker"));
  ({ UiOverrideProvider } = await import("./UiOverride"));
});

const none = () => undefined;

const type = (input: Element, value: string) => {
  const key = Object.keys(input).find((name) => name.startsWith("__reactProps$")) ?? "";
  const props = (input as unknown as { [key: string]: { onChange?: (event: unknown) => void } | undefined })[key];
  act(() => props?.onChange?.({ target: { value } }));
};
const shown = (node: ReactNode, check: (root: HTMLElement) => void) => {
  const { container, unmount } = mount(node);
  try {
    check(container);
  } finally {
    unmount();
  }
};

describe("a control inside a Field", () => {
  test("takes the field's label as its name, whatever kind of control it is", () => {
    const day = dayjs("2026-01-01");
    shown(
      <>
        <Field.Text label="title" value="" onChange={none} />
        <Field.TextArea label="body" value="" onChange={none} />
        <Field.Email label="mail" value="" onChange={none} />
        <Field.Phone label="phone" value="" onChange={none} />
        <Field.Password label="secret" value="" onChange={none} showConfirm />
        <Field.Number label="price" unit="$" value={1} onChange={none} />
        <Field.Switch label="open" value onChange={none} />
        <Field.Date label="day" value={day} onChange={none} />
        <Field.ToggleSelect label="size" items={["s", "m"]} value="s" onChange={none} />
        <Field.MultiToggleSelect label="days" items={["mon", "tue"]} value={["mon"]} onChange={none} />
      </>,
      () => {
        for (const name of ["Title", "Body", "Mail", "Phone", "Secret", "Price ($)", "base.passwordConfirm"])
          byRole("textbox", name);
        byRole("switch", "Open");
        byRole("textbox", "Day");
        byRole("group", "Size");
        byRole("group", "Days");
      },
    );
  });

  test("keeps the controls of one field apart by the word each is drawn with", () => {
    const day = dayjs("2026-01-01");
    shown(
      <>
        <Field.DateRange label="period" from={day} to={day} onChangeFrom={none} onChangeTo={none} />
        <Field.DoubleNumber label="range" value={[1, 2]} onChange={none} />
        <Field label="stay">
          <DatePicker.RangePicker value={[day, day]} onChange={none} />
        </Field>
        <Field.List
          label="members"
          value={["a", "b"]}
          onChange={none}
          onAdd={none}
          renderItem={(name) => <Input value={name} />}
        />
        <Field.TextList label="aliases" value={["x", ""]} onChange={none} />
      </>,
      () => {
        for (const name of ["Period base.dateFrom", "Period base.dateTo", "Stay base.rangeStart", "Stay base.rangeEnd"])
          byRole("textbox", name);
        for (const name of ["Range 1", "Range 2", "Members 1", "Members 2", "Aliases 1", "Aliases 2"])
          byRole("textbox", name);
        for (const name of ["Period", "Range", "Stay", "Members", "Aliases"])
          expect(allByRole("group").some((el) => nameOf(el) === name)).toBe(true);
        byRole("button", "base.removeItem members 2");
        byRole("button", "base.addModel members");
        byRole("button", "base.removeItem x");
        byRole("button", "base.removeItem aliases 2");
      },
    );
  });

  test("draws its own words in the language of the page", () => {
    const day = dayjs("2026-01-01");
    lang = "ko";
    try {
      shown(
        <>
          <Field.DateRange label="기간" from={day} to={day} onChangeFrom={none} onChangeTo={none} />
          <Field.Tags label="태그" value={[]} onChange={none} />
        </>,
        () => {
          byRole("textbox", "기간 시작");
          byRole("textbox", "기간 끝");
          byRole("button", "태그 추가");
        },
      );
    } finally {
      lang = "en";
    }
  });

  test("a select searched by typing is one combobox, the box typed in", () => {
    shown(
      <Field label="owner">
        <Select searchable value="a" options={[{ label: "A", value: "a" }]} onChange={none} />
      </Field>,
      () => {
        const [box, ...others] = allByRole("combobox");
        expect(others).toEqual([]);
        expect(box?.tagName).toBe("INPUT");
        expect(box && nameOf(box)).toBe("Owner");
        expect(box?.getAttribute("aria-expanded")).toBe("false");
      },
    );
  });

  test("says the description and that a value is required, and says neither of an optional field", () => {
    shown(
      <>
        <Field.Text label="title" desc="Shown in the list" value="" onChange={none} />
        <Field.Text label="memo" nullable value="" onChange={none} />
      </>,
      () => {
        const title = byRole("textbox", "Title");
        expect(descriptionOf(title)).toBe("Shown in the list");
        expect(title.getAttribute("aria-required")).toBe("true");
        const memo = byRole("textbox", "Memo");
        expect(memo.getAttribute("aria-required")).toBeNull();
        expect(memo.getAttribute("aria-describedby")).toBeNull();
      },
    );
  });

  test("a field that draws no label is named by aria-label, and so is a control of its own", () => {
    shown(
      <>
        <Field.Text aria-label="Search word" value="" onChange={none} />
        <Field.DoubleNumber aria-label="Size" value={[1, 2]} onChange={none} />
        <Switch aria-label="Sound" checked onChange={none} />
        <Radio aria-label="Plan" value="a" onChange={none}>
          <Radio.Item value="a">A</Radio.Item>
        </Radio>
        <ToggleSelect
          aria-label="Color"
          items={["red"]}
          value="red"
          nullable={false}
          validate={() => true}
          onChange={none}
        />
        <DatePicker aria-label="Birthday" value={null} onChange={none} />
        <DatePicker.TimePicker aria-label="Alarm" value={null} onChange={none} />
        <Select aria-label="Status" value="a" options={["a"]} onChange={none} />
      </>,
      () => {
        byRole("textbox", "Search word");
        byRole("textbox", "Size 1");
        byRole("switch", "Sound");
        byRole("radiogroup", "Plan");
        byRole("group", "Color");
        byRole("textbox", "Birthday");
        byRole("textbox", "Alarm");
        byRole("combobox", "Status");
      },
    );
  });

  test("a control's own name outranks the field's", () => {
    shown(
      <Field label="owner">
        <Input aria-label="Nickname" value="" />
      </Field>,
      () => {
        byRole("textbox", "Nickname");
      },
    );
  });

  test("a replaced slot is handed the name as plain props", () => {
    const Plain: AkanUiOverrides["Input"] = ({ value, "aria-labelledby": labelledBy, "aria-required": required }) => (
      <input readOnly value={value} aria-labelledby={labelledBy} aria-required={required} />
    );
    shown(
      <UiOverrideProvider value={{ Input: Plain }}>
        <Field.Text label="title" value="" onChange={none} />
      </UiOverrideProvider>,
      () => expect(byRole("textbox", "Title").getAttribute("aria-required")).toBe("true"),
    );
  });
});

describe("what a control says of its state", () => {
  test("toggle cells say which of them is chosen", () => {
    shown(
      <>
        <Field.ToggleSelect label="size" items={["s", "m"]} value="m" onChange={none} />
        <Field.MultiToggleSelect label="days" items={["mon", "tue"]} value={["mon"]} onChange={none} />
      </>,
      () => {
        const pressed = ["s", "m", "mon", "tue"].map((name) => byRole("button", name).getAttribute("aria-pressed"));
        expect(pressed).toEqual(["false", "true", "true", "false"]);
      },
    );
  });

  test("the message under a field is tied to it while it shows, and is announced", () => {
    const Form = () => {
      const [value, setValue] = useState<number | null>(1);
      return <Field.Number label="price" min={3} value={value} onChange={setValue} />;
    };
    shown(<Form />, () => {
      const price = byRole("textbox", "Price");
      expect(price.getAttribute("aria-invalid")).toBe("true");
      expect(descriptionOf(price)).toBe("base.numberTooSmallError 3");
      expect(document.getElementById(price.getAttribute("aria-describedby") ?? "")?.getAttribute("aria-live")).toBe(
        "polite",
      );
    });
    shown(<Field.Number label="price" min={3} value={4} onChange={none} />, () => {
      const price = byRole("textbox", "Price");
      expect(price.getAttribute("aria-invalid")).toBeNull();
      expect(price.getAttribute("aria-describedby")).toBeNull();
    });
  });

  test("the button that shows a password has a name and says whether it does", () => {
    shown(<Field.Password label="secret" value="abc" onChange={none} />, () => {
      const eye = byRole("button", "base.showPassword");
      expect(eye.getAttribute("aria-pressed")).toBe("false");
      act(() => eye.click());
      expect(eye.getAttribute("aria-pressed")).toBe("true");
    });
  });
});

describe("Field.Tags with a keyboard", () => {
  test("a tag is removed from its own button, and focus stays in the field", () => {
    const Form = () => {
      const [tags, setTags] = useState(["red", "blue"]);
      return <Field.Tags label="tags" value={tags} onChange={setTags} />;
    };
    shown(<Form />, (root) => {
      pressKey(byRole("button", "base.removeItem blue"), "Enter");
      expect(root.textContent).not.toContain("blue");
      expect(document.activeElement).toBe(byRole("button", "base.newTag"));
      pressKey(byRole("button", "base.newTag"), "Enter");
      const input = byRole("textbox", "Tags");
      expect(document.activeElement).toBe(input);
      pressKey(input, "Escape");
      expect(document.activeElement).toBe(byRole("button", "base.newTag"));
    });
  });

  test("a tag typed and left is added, and the focus stays where the person took it", () => {
    const Form = () => {
      const [tags, setTags] = useState(["red"]);
      return (
        <>
          <Field.Tags label="tags" value={tags} onChange={setTags} />
          <Field.Text label="title" value="" onChange={none} />
        </>
      );
    };
    shown(<Form />, (root) => {
      pressKey(byRole("button", "base.newTag"), "Enter");
      type(byRole("textbox", "Tags"), "blue");
      act(() => byRole("textbox", "Title").focus());
      expect(root.textContent).toContain("blue");
      expect(document.activeElement).toBe(byRole("textbox", "Title"));

      pressKey(byRole("button", "base.newTag"), "Enter");
      type(byRole("textbox", "Tags"), "green");
      pressKey(byRole("textbox", "Tags"), "Enter");
      expect(root.textContent).toContain("green");
      expect(document.activeElement).toBe(byRole("button", "base.newTag"));
    });
  });
});
