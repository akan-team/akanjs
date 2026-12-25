import { describe, expect, test } from "bun:test";
import { CalledEndpoints } from "./calledEndpoints";

const owners = ["apps/shop", "libs/shared"];
const invoiceFile = "apps/shop/lib/invoice/invoice.signal.ts";

const signal = (endpoints: string, { model = "invoice", slices = "" } = {}) => `
import { endpoint, internal, slice } from "akanjs/signal";
export class Internal extends internal(srv.${model}, () => ({})) {}
export class Slice extends slice(srv.${model}, { guards: { root: Admin, get: Public, cru: User } }, (init) => ({ ${slices} })) {}
export class Endpoint extends endpoint(srv.${model}, ({ query, mutation, pubsub, message }) => ({
  ${endpoints}
})) {}`;

type Files = Record<string, string>;
const between = (before: Files, after: Files) => {
  const base = new CalledEndpoints(new Map(Object.entries(before)));
  return CalledEndpoints.changesBetween(base, new CalledEndpoints(new Map(Object.entries(after)), base), owners);
};
const told = (changes: ReturnType<typeof between>) =>
  changes.map(({ name, problem }) => `${name} ${problem ?? "is gone"}`);
const invoice = (before: string, after: string) =>
  told(between({ [invoiceFile]: signal(before) }, { [invoiceFile]: signal(after) }));

const hold = (chain: string, { verb = "mutation", returns = "cnst.Invoice", option = "" } = {}) =>
  `hold: ${verb}(${returns}, { guards: [User]${option} })${chain}.exec(async function () { return null; }),`;

describe("CalledEndpoints", () => {
  test.each([
    ["a rename", hold(""), hold("").replace("hold", "pause"), ["hold is gone"]],
    ["a new kind", hold(""), hold("", { verb: "query" }), ["hold was a mutation and is a query"]],
    ["a new address", hold(""), hold("", { option: ', path: "/v2/hold"' }), ["hold has another address"]],
    [
      "a new address beside options that are spread in",
      hold("", { option: ', ...route, path: "hold"' }),
      hold("", { option: ', ...route, path: "v2/hold"' }),
      ["hold has another address"],
    ],
    ["a new verb", hold("", { option: ', method: "PUT"' }), hold(""), ["hold has another address"]],
    ["a new path part", hold(""), hold('.param("id", ID)'), ['hold newly requires "id"']],
    [
      "a path part less",
      hold('.param("id", ID).param("day", String)'),
      hold('.param("day", String)'),
      ['hold no longer takes "id"'],
    ],
    [
      "path parts in another order",
      hold('.param("id", ID).param("day", String)'),
      hold('.param("day", String).param("id", ID)'),
      ['hold takes "day" in the place of "id"'],
    ],
    [
      "a path part of another type",
      hold('.param("n", String)'),
      hold('.param("n", Int)'),
      ['hold takes "n" as Int and took String'],
    ],
    ["a required body argument", hold(""), hold('.body("why", String)'), ['hold newly requires "why"']],
    [
      "an optional argument that is required now",
      hold('.body("why", String, { nullable: true })'),
      hold('.body("why", String)'),
      ['hold now requires "why"'],
    ],
    [
      "an optional argument with another name",
      hold('.body("why", String, { nullable: true })'),
      hold('.body("reason", String, { nullable: true })'),
      ['hold no longer reads "why"'],
    ],
    [
      "one value that becomes a list",
      hold('.body("tag", String)'),
      hold('.body("tag", [String])'),
      ['hold takes "tag" as [String] and took String'],
    ],
    [
      "a new socket message part",
      hold('.msg("a", Int)', { verb: "message" }),
      hold('.msg("a", Int).msg("b", Int)', { verb: "message" }),
      ['hold newly requires "b"'],
    ],
    ["another answer", hold(""), hold("", { returns: "Boolean" }), ["hold answers Boolean and answered Invoice"]],
    [
      "a smaller answer",
      hold(""),
      hold("", { returns: "cnst.LightInvoice" }),
      ["hold answers LightInvoice and answered Invoice"],
    ],
  ])("names %s", (_, before, after, expected) => {
    expect(invoice(before, after)).toEqual(expected);
  });

  test.each([
    ["a new endpoint", hold(""), hold("") + hold("").replace("hold", "pause")],
    ["another name of a path part", hold('.param("id", ID)'), hold('.param("invoiceId", ID)')],
    ["a new optional argument", hold(""), hold('.body("why", String, { nullable: true }).search("at", String)')],
    ["an argument the server stopped reading", hold('.body("why", String)'), hold("")],
    ["a required argument that became optional", hold('.body("a", ID)'), hold('.body("a", ID, { nullable: true })')],
    ["an id read as text", hold('.param("id", ID)'), hold('.param("id", String)')],
    ["a wider number", hold('.body("n", Int)'), hold('.body("n", Float)')],
    [
      "the whole model for its light one",
      hold("", { returns: "cnst.LightInvoice" }),
      hold("", { returns: "cnst.Invoice" }),
    ],
    [
      "address options that were spread in and are written out",
      hold("", { option: ', ...route, path: "hold"' }),
      hold("", { option: ', prefix: false, path: "/hold"' }),
    ],
    ["an answer of any shape", hold("", { returns: "String" }), hold("", { returns: "Any" })],
    ["an argument whose options are kept elsewhere", hold(""), hold('.body("why", String, optional)')],
    ["a list of endpoints that is spread in", hold(""), "...shared,"],
    ["another guard and a deadline", hold(""), hold("", { option: ", timeout: 5000, mcp: false" })],
  ])("has nothing to say of %s", (_, before, after) => {
    expect(invoice(before, after)).toEqual([]);
  });

  test("lets one marked @deprecated in an earlier change go, and not one that was only marked now", () => {
    const marked = `/** @deprecated \`pause\` took over. */\n${hold("")}`;
    expect(invoice(marked, "")).toEqual([]);
    expect(invoice(hold(""), marked)).toEqual([]);
    expect(invoice(marked, `/** @deprecated */\n${hold('.body("why", String)')}`)).toEqual([
      'hold newly requires "why"',
    ]);
    expect(invoice(`${marked}\n${hold("").replace("hold", "send")}`, "")).toEqual(["send is gone"]);
  });

  test("reads a named slice as the list it answers", () => {
    const slice = (slices: string) => ({ [invoiceFile]: signal("", { slices }) });
    const inOrg = 'inOrg: init({ guards: [User] }).param("orgId", ID).exec(function () { return {}; }),';
    expect(told(between(slice(inOrg), slice("")))).toEqual(["invoiceListInOrg is gone"]);
    expect(told(between(slice(inOrg), slice(inOrg.replace('.param("orgId", ID)', ""))))).toEqual([
      'invoiceListInOrg no longer takes "orgId"',
    ]);
    expect(told(between(slice(inOrg), slice(inOrg.replace(".exec", '.search("text", String).exec'))))).toEqual([]);
  });

  test("reads an app with its libs: a move between modules is no change, and another app's file is not read", () => {
    const [shared, util] = ["libs/shared/lib/user/user.signal.ts", "libs/util/lib/_util/util.signal.ts"];
    const send = hold("").replace("hold", "send");
    expect(told(between({ [shared]: signal(hold("")) }, { [invoiceFile]: signal(hold("")) }))).toEqual([]);
    expect(told(between({ [shared]: signal(hold("") + send) }, { [shared]: signal(send) }))).toEqual(["hold is gone"]);
    expect(told(between({ [util]: signal(hold("")) }, { [util]: signal("") }))).toEqual([]);
  });

  test("places a gone endpoint where it stood, and at no line once its file is gone", () => {
    const was = { [invoiceFile]: signal(hold("")) };
    expect(between(was, { [invoiceFile]: signal("") })).toEqual([
      { name: "hold", problem: null, file: invoiceFile, line: 6 },
    ]);
    expect(between(was, {})).toEqual([{ name: "hold", problem: null, file: invoiceFile, line: 0 }]);
  });
});
