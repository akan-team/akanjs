import { describe, expect, test } from "bun:test";
import { PageScripts, type RouteFileLists } from "./PageScripts";

const lists: RouteFileLists = {
  files: ["rsc", "layout", "store", "chat", "agent"].map((name) => ({ file: `/${name}.js`, servedBytes: 1 })),
  routes: { "/:lang/docs": [0, 1, 2], "/:lang/:page": [0, 1], "/:lang": [0] },
  opened: { "/:lang/docs": [3, 4] },
};
const imports = new Map([["/layout.js", ["/rsc.js", "/store.js"]]]);

describe("PageScripts", () => {
  test("agrees with a page that fetched its first list and what it opens", () => {
    const docs = new PageScripts(lists, "/en/docs/");
    expect(docs.route).toBe("/:lang/docs");
    expect(docs.held(["/rsc.js", "/layout.js", "/store.js", "/chat.js", "/agent.js"], imports)).toEqual({
      unlisted: [],
      unfetched: [],
      unfollowed: [],
      opened: ["/chat.js", "/agent.js"],
      unopened: [],
    });
  });

  test("names a script in neither list, one that was never fetched, and one the first list stops short of", () => {
    const page = new PageScripts(lists, "/en/blog");
    expect(page.route).toBe("/:lang/:page");
    expect(page.held(["/rsc.js", "/store.js"], imports)).toMatchObject({
      unlisted: ["/store.js"],
      unfetched: ["/layout.js"],
      unfollowed: ["/store.js"],
    });
  });

  test("tells a part that stayed shut from a script that is missing", () => {
    const { unfetched, unopened } = new PageScripts(lists, "/en/docs").held(
      ["/rsc.js", "/layout.js", "/store.js"],
      imports,
    );
    expect(unfetched).toEqual([]);
    expect(unopened).toEqual(["/chat.js", "/agent.js"]);
  });

  test("refuses a path the build has no route for", () => {
    expect(() => new PageScripts(lists, "/en/docs/more")).toThrow("no route for /en/docs/more");
  });
});
