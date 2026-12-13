import { describe, expect, test } from "bun:test";
import { crudEndpointsOf, crudVerbs, mcpBaseVerbOf, slicePageArgs } from ".";

describe("crudEndpointsOf", () => {
  test("declares the five generated endpoints of a model, in mount order", () => {
    const id = { type: "param", name: "blogPostId", of: "id" };
    const data = { type: "body", name: "data", of: "input" };
    expect<unknown>(crudEndpointsOf("blogPost")).toEqual([
      { key: "blogPost", verb: "get", type: "query", returns: "full", args: [id] },
      { key: "lightBlogPost", verb: "get", type: "query", returns: "light", args: [id] },
      { key: "createBlogPost", verb: "create", type: "mutation", returns: "full", args: [data] },
      { key: "updateBlogPost", verb: "update", type: "mutation", returns: "full", args: [id, data] },
      { key: "removeBlogPost", verb: "remove", type: "mutation", returns: "full", args: [id] },
    ]);
    expect(new Set(crudEndpointsOf("blogPost").map(({ verb }) => verb))).toEqual(new Set(crudVerbs));
  });

  test("names the verb of a generated endpoint and of nothing else", () => {
    expect(mcpBaseVerbOf("blogPost", "lightBlogPost")).toBe("get");
    expect(mcpBaseVerbOf("blogPost", "updateBlogPost")).toBe("update");
    expect(mcpBaseVerbOf("blogPost", "blogPostList")).toBeNull();
    expect(mcpBaseVerbOf("blogPost", "createComment")).toBeNull();
  });

  test("declares a slice list's page arguments in the order the server reads them", () => {
    expect(slicePageArgs.map(({ name, refName }) => `${name}:${refName}`)).toEqual([
      "skip:Int",
      "limit:Int",
      "sort:String",
    ]);
  });
});
