import "../../test/registerDom";
import { beforeAll, describe, expect, mock, test } from "bun:test";
import { itemFixtureOf, l, mountSuspense, rootSliceArgs, setTestEnv, waitFor } from "../testHelpers.fixture";

const slice = { refName: "numberTestItem", sliceName: "numberTestItem", argLength: 2 };
const page = { lang: "en" };
let Data: typeof import("./index").Data;
let makeStore: () => void;

beforeAll(async () => {
  setTestEnv("listnumberstest");
  const { Insight, storeMaker } = await itemFixtureOf("numberTestItem");
  const { registerClientRuntime } = await import("akanjs/client");
  registerClientRuntime({
    usePage: () => ({ path: "/", lang: page.lang, l }),
    fetch: {
      sortKeyMap: new Map([[slice.refName, ["latest"]]]),
      filterQueryMap: new Map([[slice.refName, { any: [] }]]),
    },
  } as never);
  const calls = {
    numberTestItemList: mock(async () => []),
    numberTestItemInsight: mock(async () => new Insight({ count: 12_345 })),
  };
  makeStore = storeMaker({ root: "listNumbersRoot", calls, sliceArgs: rootSliceArgs });
  ({ Data } = await import("./index"));
});

describe("the numbers over a list", () => {
  test("are written as in the page's language, whatever the browser's is", async () => {
    const drawn: (string | undefined)[][] = [];
    for (const lang of ["de", "pl", "en"]) {
      page.lang = lang;
      makeStore();
      const { container, unmount } = await mountSuspense(
        <>
          <Data.ListContainer slice={slice} title="Items" />
          <Data.Insight slice={slice} insight={{ count: 12_345 }} columns={["count"]} />
          <Data.Dashboard slice={slice} summary={{ total: 1234.5 }} columns={["total"]} />
        </>,
      );
      await waitFor(() => /\d{2}/.test(container.querySelector("h2 + span")?.textContent ?? ""));
      const numbers = [...container.querySelectorAll(".tabular-nums")].map((el) => el.textContent ?? undefined);
      drawn.push(numbers.filter((number) => /\d{2}/.test(number ?? "")));
      unmount();
    }
    expect(drawn).toEqual([
      ["12.345", "12.345", "1.234,5"],
      ["12\u00a0345", "12\u00a0345", "1234,5"],
      ["12,345", "12,345", "1,234.5"],
    ]);
  });
});
