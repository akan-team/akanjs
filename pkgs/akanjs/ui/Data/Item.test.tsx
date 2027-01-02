import "../../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import { dayjs, FIELD_META } from "akanjs/base";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { setTestEnv } from "../testHelpers.fixture";

let convToAntdColumn: typeof import("./Item").convToAntdColumn;
let Item: typeof import("./Item").default;

beforeAll(async () => {
  setTestEnv("itemcolumntest");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({
      path: "/",
      lang: "en",
      l: Object.assign((key: string) => key, { _: (key: string) => texts[key] ?? key }),
    }),
    fetch: { sortKeyMap: new Map() },
  } as never);
  ({ convToAntdColumn, default: Item } = await import("./Item"));
});

const texts: Record<string, string> = {
  "orderStatus.inProgress": "진행 중",
  "orderKind.gift": "선물",
  "orderKind.sample": "견본",
};

const cellOf = (column: Parameters<typeof convToAntdColumn>[0], value: unknown) => {
  const { render } = convToAntdColumn(column);
  return renderToStaticMarkup((render ? render(value as never, {} as never) : value) as ReactNode);
};

describe("convToAntdColumn", () => {
  test("renders a date field by its value, whatever the column is named", () => {
    const grantedAt = dayjs("2020-01-02T03:04:05Z");
    expect(() => cellOf("grantedAt", grantedAt)).not.toThrow();
    expect(cellOf("grantedAt", grantedAt)).toBe(cellOf("createdAt", grantedAt).replace(/^<div>|<\/div>$/g, ""));
    expect(cellOf({ key: "expireAt" }, grantedAt.toDate())).not.toContain("$isDayjsObject");
  });

  test("prints any other value as text, and keeps a column's own renderer", () => {
    expect(cellOf("productId", "prod-1")).toBe("prod-1");
    expect(cellOf("membershipDays", 30)).toBe("30");
    expect(cellOf("luna", null)).toBe("");
    expect(cellOf({ key: "luna", render: (value: number) => `${value} L` }, 5)).toBe("5 L");
  });
});

test("prints a status and a role in the reader's language, and as stored where the app wrote no text", () => {
  class Order {
    static [FIELD_META] = {
      status: { enum: { refName: "orderStatus" } },
      roles: { enum: { refName: "orderRole" } },
    };
  }
  const order = new Order();
  const printed = (column: string, value: unknown) =>
    renderToStaticMarkup(convToAntdColumn(column).render?.(value as never, order as never) as ReactNode);
  expect(printed("status", "inProgress")).toContain(">진행 중<");
  expect(printed("status", "closed")).toContain(">closed<");
  expect(
    renderToStaticMarkup(convToAntdColumn("roles").render?.(["admin"] as never, order as never) as ReactNode),
  ).toContain(">admin<");
  expect(
    renderToStaticMarkup(convToAntdColumn("status").render?.("open" as never, {} as never) as ReactNode),
  ).toContain(">open<");
});

test("prints an enum in the reader's language under any name, one value or several", () => {
  class Order {
    static [FIELD_META] = { kind: { enum: { refName: "orderKind" } }, kinds: { enum: { refName: "orderKind" } } };
  }
  const printed = (column: Parameters<typeof convToAntdColumn>[0], value: unknown) =>
    renderToStaticMarkup(convToAntdColumn(column).render?.(value as never, new Order() as never) as ReactNode);
  expect(printed("kind", "gift")).toBe("선물");
  expect(printed({ key: "kind", title: "Kind" }, "gift")).toBe("선물");
  expect(printed("kinds", ["gift", "sample", "other"])).toBe("선물, 견본, other");
  expect([printed("kinds", []), printed("kind", null), printed("note", "gift")]).toEqual(["", "", "gift"]);
});

describe("Data.Item", () => {
  const slice = { refName: "itemTestModel", sliceName: "itemTestModel", argLength: 0 };
  const model = { id: "aaaaaaaaaaaaaaaaaaaaaaaa", name: "Ada", createdAt: dayjs("2020-01-02T03:04:05Z") };
  const cardOf = (columns: string[]) => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(
      <Item model={model} slice={slice} columns={columns} actions={["edit", "view"]} />,
    );
    const card = host.firstElementChild?.firstElementChild as HTMLElement;
    return { rows: [...card.children] as HTMLElement[], card };
  };

  test("puts the time beside the actions when it is all the header would hold", () => {
    const { rows, card } = cardOf(["name", "createdAt"]);

    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("Ada");
    expect(rows[1]?.children).toHaveLength(2);
    expect(rows[1]?.lastElementChild?.querySelectorAll("button")).toHaveLength(2);
    expect(card.className).not.toContain("mt-2");
  });

  test("keeps the time in the header beside an id", () => {
    const { rows } = cardOf(["id", "name", "createdAt"]);

    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain("aaaa");
    expect(rows[2]?.children).toHaveLength(1);
  });
});
