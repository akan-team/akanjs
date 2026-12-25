import { describe, expect, test } from "bun:test";
import { CalledEndpoints } from "./calledEndpoints";
import { RenamedClasses } from "./renamedClasses";

const owners = ["apps/shop", "libs/shared"];
const invoiceFile = "apps/shop/lib/invoice/invoice.signal.ts";
const billFile = "apps/shop/lib/bill/bill.signal.ts";
const desk = "apps/shop/lib/_desk/desk.signal.ts";
const util = "apps/shop/lib/_util/util.signal.ts";
const shared = "libs/shared/lib/user/user.signal.ts";

const signal = (endpoints: string, { model = "invoice", slices = "", spreads = "" } = {}) => `
import { endpoint, internal, slice } from "akanjs/signal";
export class Internal extends internal(srv.${model}, () => ({})) {}
export class Slice extends slice(srv.${model}, { guards: { root: Admin, get: Public, cru: User } }, (init) => ({ ${slices} })${spreads && `, ...${model}.slices`}) {}
export class Endpoint extends endpoint(srv.${model}, ({ query, mutation, pubsub, message }) => ({
  ${endpoints}
})${spreads && `, ...${model}.endpoints`}) {}`;

type Files = Record<string, string>;
const between = (before: Files, after: Files, renamed?: RenamedClasses, of = owners) => {
  const base = new CalledEndpoints(new Map(Object.entries(before)));
  const working = new CalledEndpoints(new Map(Object.entries(after)), base);
  return CalledEndpoints.changesBetween(base, working, of, renamed);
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
    [
      "a new address",
      hold('.param("id", ID)'),
      hold('.param("id", ID)', { option: ', path: "/v2/hold/:id"' }),
      ["hold was at POST /invoice/hold/:id and is at POST /invoice/v2/hold/:id"],
    ],
    [
      "an address outside the API",
      hold(""),
      hold("", { option: ", globalPrefix: false" }),
      [
        "hold was at POST /invoice/hold under the app's API prefix and is at POST /invoice/hold outside the app's API prefix",
      ],
    ],
    [
      "a new address beside options that are spread in",
      hold("", { option: ', ...route, path: "hold"' }),
      hold("", { option: ', ...route, path: "v2/hold"' }),
      ["hold has another address"],
    ],
    [
      "a new verb",
      hold("", { option: ', method: "PUT"' }),
      hold(""),
      ["hold was at PUT /invoice/hold and is at POST /invoice/hold"],
    ],
    [
      "two values of a written path that change places",
      hold('.param("org", ID).param("id", ID)', { option: ', path: "/hold/:org/:id"' }),
      hold('.param("org", ID).param("id", ID)', { option: ', path: "/hold/:id/:org"' }),
      ['hold takes "id" in the place of "org"'],
    ],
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
      ['hold reads "reason" where it read "why"'],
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
    ["an argument that may be nullable", hold(""), hold('.body("why", String, { nullable: !strict })')],
    ["the same, written in short", hold(""), hold('.body("why", String, { nullable })')],
    [
      "values declared in another order beside a written path",
      hold('.param("org", ID).param("id", ID)', { option: ', path: "/hold/:org/:id"' }),
      hold('.param("id", ID).param("org", ID)', { option: ', path: "/hold/:org/:id"' }),
    ],
    ["a list of endpoints that is spread in", hold(""), "...shared,"],
    [
      "the kept address of a renamed endpoint",
      hold(""),
      hold("", { option: ', name: "hold"' }).replace("hold", "pause"),
    ],
    [
      "the same, with its path written out",
      hold('.param("id", ID)'),
      hold('.param("id", ID)', { option: ', path: "/hold/:id"' }).replace("hold", "pause"),
    ],
    [
      "defaults that are written out",
      hold('.param("id", ID)'),
      hold('.param("id", ID)', { option: ', method: "POST", prefix: "/invoice/", path: "hold/:invoiceId"' }),
    ],
    [
      "a verb a query does not take",
      hold("", { verb: "query" }),
      hold("", { verb: "query", option: ', method: "PUT"' }),
    ],
    ["a path kept in a constant", hold("", { option: ', path: "/hold"' }), hold("", { option: ", path: holdPath" })],
    [
      "options kept elsewhere",
      hold("", { option: ', path: "/hold"' }),
      hold("").replace("{ guards: [User] }", "options"),
    ],
    [
      "an optional argument taken out and another added after the rest",
      hold('.body("why", String, optional).body("day", Date, optional)'),
      hold('.body("day", Date, optional).body("lang", String, optional)'),
    ],
    [
      "a socket message with an HTTP address",
      hold("", { verb: "message" }),
      hold("", { verb: "message", option: ', path: "/x"' }),
    ],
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

  test("a model's endpoint is mounted under its name, so a move to another module is a new address", () => {
    const [invoices, bills] = [signal(hold("")), signal(hold(""), { model: "bill" })];
    const none = { [invoiceFile]: signal(""), [billFile]: signal("", { model: "bill" }) };
    const moved = (after: Files) => told(between({ ...none, [invoiceFile]: invoices }, { ...none, ...after }));
    expect(moved({ [billFile]: bills })).toEqual(["hold was at POST /invoice/hold and is at POST /bill/hold"]);
    expect(moved({ [desk]: signal(hold(""), { model: "desk" }) })).toEqual([
      "hold was at POST /invoice/hold and is at POST /hold",
    ]);
    const kept = signal(hold("", { option: ', prefix: "invoice"' }), { model: "bill" });
    expect(moved({ [billFile]: kept })).toEqual([]);
    expect(moved({ [billFile]: signal(hold("", { option: ", ...route" }), { model: "bill" }) })).toEqual([]);
  });

  test("a pubsub and a message are mounted by their bare name, so a move to another module is no change", () => {
    const sockets = hold("", { verb: "pubsub" }) + hold("", { verb: "message" }).replace("hold", "say");
    const ofBill = signal(sockets, { model: "bill" });
    expect(told(between({ [invoiceFile]: signal(sockets) }, { [billFile]: ofBill }))).toEqual([]);
    expect(told(between({ [invoiceFile]: signal(sockets) }, { [billFile]: ofBill.replace("say", "tell") }))).toEqual([
      "say is gone",
    ]);
  });

  test("an app's own module takes the place of a library's, whose endpoints it holds only by spreading them", () => {
    const ofShop = "apps/shop/lib/user/user.signal.ts";
    const model = "user";
    const inOrg = "inOrg: init({ guards: [User] }).exec(function () { return {}; }),";
    const lib = { [shared]: signal(hold(""), { model, slices: inOrg }) };
    const own = (option: string, spreads = "") => ({
      [ofShop]: signal(option && hold("", { option }), { model, spreads }),
    });
    const lost = ["hold", "userListInOrg"].map((name) => ({
      name,
      problem: "the user module of apps/shop does not take over from libs/shared",
      kind: "covered" as const,
      file: ofShop,
      line: name === "hold" ? 5 : 4,
    }));

    expect(between(lib, { ...lib, ...own("") })).toEqual(lost);
    expect(between({ ...lib, ...own("", "spread") }, { ...lib, ...own("") })).toEqual(lost);
    expect(between(lib, { ...lib, ...own("", "spread") })).toEqual([]);
    expect(told(between(lib, { ...lib, ...own(', name: "enter"', "spread") }))).toEqual([
      "hold was at POST /user/hold and is at POST /user/enter",
    ]);
    const marked = { [shared]: signal(`/** @deprecated */\n${hold("")}`, { model }) };
    expect(between(marked, { ...marked, ...own("") })).toEqual([]);
    expect(told(between(lib, own("")))).toEqual(["hold is gone", "userListInOrg is gone"]);
  });

  test("among libraries the one that uses the other wins, and each has to spread the one below", () => {
    const [inner, outer] = ["libs/util/lib/user/user.signal.ts", shared];
    const ofApp = ["apps/shop", "libs/util", "libs/shared"];
    const at = (option: string, spreads = "") => signal(option && hold("", { option }), { model: "user", spreads });
    const both = (outermost: string) => ({ [inner]: at(', name: "in"'), [outer]: outermost });
    const change = (before: string, after: string) => told(between(both(before), both(after), undefined, ofApp));
    expect(change(at(', name: "out"'), at("", "spread"))).toEqual([
      "hold was at POST /user/out and is at POST /user/in",
    ]);
    expect(change(at("", "spread"), at(""))).toEqual([
      "hold the user module of libs/shared does not take over from libs/util",
    ]);
  });

  test("a slice that is no longer live leaves the older builds without its changes", () => {
    const inOrg = (live: string) => ({
      [invoiceFile]: signal("", { slices: `inOrg: init({ guards: [User] }).exec(function () { return {}; })${live},` }),
    });
    expect(told(between(inOrg(".live()"), inOrg("")))).toEqual([
      "invoiceListInOrg no longer tells of changes, since it lost its `.live()`",
    ]);
    expect(between(inOrg(""), inOrg(".live()"))).toEqual([]);
  });

  test("a move is no change between services, and where an app takes over the model of a lib", () => {
    const service = (model: string) => signal(hold(""), { model });
    expect(told(between({ [util]: service("util") }, { [desk]: service("desk") }))).toEqual([]);
    const ofShop = "apps/shop/lib/user/user.signal.ts";
    expect(told(between({ [shared]: service("user") }, { [ofShop]: service("user") }))).toEqual([]);
  });

  test("a class the change renamed is the same type, and one that was there before is another", () => {
    const names = (...classes: string[]) =>
      new Map([
        ["apps/shop/lib/invoice/invoice.constant.ts", classes.map((name) => `export class ${name} extends`).join("\n")],
      ]);
    const answers = (returns: string, why = "Reason") => ({
      [invoiceFile]: signal(hold(`.body("why", cnst.${why})`, { returns })),
    });
    const renamed = new RenamedClasses(names("Invoice", "Reason"), names("Bill", "HoldReason"));
    expect(told(between(answers("[cnst.Invoice]"), answers("[cnst.Bill]", "HoldReason"), renamed))).toEqual([]);
    expect(told(between(answers("cnst.Invoice"), answers("cnst.Order"), renamed))).toEqual([
      "hold answers Order and answered Invoice",
    ]);
    const kept = new RenamedClasses(names("Invoice", "Reason"), names("Invoice", "Reason", "Bill"));
    expect(told(between(answers("cnst.Invoice"), answers("cnst.Bill"), kept))).toEqual([
      "hold answers Bill and answered Invoice",
    ]);
  });

  test("reads an app with its libs, and not another app's file", () => {
    const send = hold("").replace("hold", "send");
    expect(told(between({ [shared]: signal(hold("") + send) }, { [shared]: signal(send) }))).toEqual(["hold is gone"]);
    const cafe = "apps/cafe/lib/_util/util.signal.ts";
    expect(told(between({ [cafe]: signal(hold("")) }, { [cafe]: signal("") }))).toEqual([]);
  });

  test("calls it a move only where the address is what changed", () => {
    const kindOf = (after: string) =>
      between({ [invoiceFile]: signal(hold("")) }, { [invoiceFile]: signal(after) }).map(({ kind }) => kind);
    expect(kindOf(hold("", { option: ', path: "/pause"' }))).toEqual(["moved"]);
    expect(kindOf(hold('.param("id", ID)'))).toEqual(["reshaped"]);
    expect(kindOf(hold("").replace("mutation(", "query("))).toEqual(["reshaped"]);
  });

  test("places a gone endpoint where it stood, and at no line once its file is gone", () => {
    const was = { [invoiceFile]: signal(hold("")) };
    expect(between(was, { [invoiceFile]: signal("") })).toEqual([
      { name: "hold", problem: null, kind: "gone", file: invoiceFile, line: 6 },
    ]);
    expect(between(was, {})).toEqual([{ name: "hold", problem: null, kind: "gone", file: invoiceFile, line: 0 }]);
  });
});
