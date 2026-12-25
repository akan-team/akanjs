import "../test/registerDom";
import { describe, expect, test } from "bun:test";
import { Binary, FIELD_META } from "akanjs/base";
import { ConstantRegistry, via } from ".";

/** Runs `declare` as a server does, where there is no window. */
const onServer = <T>(declare: () => T): T => {
  const { window: held } = globalThis;
  Object.defineProperty(globalThis, "window", { value: undefined, configurable: true, writable: true });
  try {
    return declare();
  } finally {
    Object.defineProperty(globalThis, "window", { value: held, configurable: true, writable: true });
  }
};

const shopOf = (reads: string[]) => {
  const read = <Fields>(name: string, fields: Fields) => {
    reads.push(name);
    return fields;
  };
  class LazyMark extends via((field) => read("mark", { name: field(String, { text: "title" }) })) {}
  class LazyShopInput extends via((field) =>
    read("input", { title: field(String), openAt: field(Date), marks: field([LazyMark]) }),
  ) {}
  class LazyShopObject extends via(LazyShopInput, (field) => read("object", { closed: field(Boolean) })) {}
  class LightLazyShop extends via(LazyShopObject, ["title", "openAt"] as const, () => read("light", {})) {
    label() {
      return `${this.title} ${this.openAt.year()}`;
    }
  }
  class LazyShop extends via(LazyShopObject, LightLazyShop, () => read("full", {})) {}
  class LazyShopInsight extends via(LazyShop, () => read("insight", {})) {}
  return { LazyMark, LazyShopInput, LazyShopObject, LightLazyShop, LazyShop, LazyShopInsight };
};

describe("a model declared in a browser", () => {
  test("reads its fields at the first use, and only the classes that use needs", () => {
    const reads: string[] = [];
    const shop = shopOf(reads);
    ConstantRegistry.buildModel(
      "lazyShop",
      shop.LazyShopInput,
      shop.LazyShopObject,
      shop.LazyShop,
      shop.LightLazyShop,
      shop.LazyShopInsight,
      shop,
    );
    expect(ConstantRegistry.getRefName(shop.LazyShop)).toBe("lazyShop");
    expect(reads).toEqual([]);

    const light = new shop.LightLazyShop({ title: "Mori", openAt: "2026-12-25T00:00:00Z" as never });
    expect(light.label()).toBe("Mori 2026");
    expect([...reads].sort((a, b) => a.localeCompare(b))).toEqual(["input", "light", "object"]);

    expect(new shop.LazyShop({ title: "Mori" }).label).toBeInstanceOf(Function);
    expect(reads.filter((read) => read === "input")).toHaveLength(1);
    expect(reads).not.toContain("insight");
  });

  test("says of itself what the same declaration says on a server", () => {
    const [lazy, whole] = [shopOf([]), onServer(() => shopOf([]))];
    const factsOf = ({ LazyShop, LazyMark }: ReturnType<typeof shopOf>) => ({
      fields: Object.keys(LazyShop[FIELD_META]),
      children: [...LazyShop.children].map((child) => (child as unknown) === LazyMark),
      relations: LazyShop.relations.size,
      enums: LazyShop.enums.size,
      text: [...LazyShop.text.children.title],
      cascade: LazyShop.cascade.removeRef.size,
      defaults: LazyShop.getDefault(),
      methods: typeof LazyShop.prototype.label,
      json: JSON.stringify(new LazyShop({ title: "Mori", openAt: "2026-12-25T00:00:00Z" as never })),
    });
    expect(factsOf(lazy)).toEqual(factsOf(whole));
    expect(factsOf(whole)).toMatchObject({ children: [true], text: ["marks.name"], methods: "function" });
  });

  test("keeps a field of another model's input embedded, read after that model is registered", () => {
    class LazyDeskInput extends via((field) => ({ floor: field(String) })) {}
    class LazyDeskObject extends via(LazyDeskInput, () => ({})) {}
    class LightLazyDesk extends via(LazyDeskObject, ["floor"] as const, () => ({})) {}
    class LazyDesk extends via(LazyDeskObject, LightLazyDesk, () => ({})) {}
    class LazyDeskInsight extends via(LazyDesk, () => ({})) {}
    class LazyRoom extends via((field) => ({ desk: field(LazyDeskInput), desks: field([LightLazyDesk]) })) {}
    ConstantRegistry.buildModel(
      "lazyDesk",
      LazyDeskInput,
      LazyDeskObject,
      LazyDesk,
      LightLazyDesk,
      LazyDeskInsight,
      {},
    );
    expect(LazyDeskInput.modelType).toBe("input");
    expect(LazyRoom[FIELD_META].desk.isScalar).toBe(true);
    expect(LazyRoom[FIELD_META].desks.isScalar).toBe(false);
  });

  test("leaves a wrong declaration to the server, which refuses it where it stands", () => {
    const declare = () => via((field) => ({ body: field(Binary as never) }));
    expect(() => onServer(declare)).toThrow("not storable");
    const Wrong = declare();
    expect(() => new Wrong()).toThrow("not storable");
  });
});
