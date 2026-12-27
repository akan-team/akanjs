import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { CSR_GONE_SCRIPT } from "./csrChunks";

const entry = "http://localhost/shop/_akan/csr/entry0.js";

interface Lost {
  /** The attributes of the script that did not load. */
  script?: string;
  status?: number;
  native?: object;
  storage?: Storage;
}

const reloadsAfter = async ({ script = `src="${entry}"`, status = 404, native, storage }: Lost) => {
  const window = new Window({ url: "http://localhost/shop/" });
  const { document } = window;
  document.head.innerHTML = `<script type="text/plain" ${script}></script>`;
  let reloads = 0;
  const self = { addEventListener: document.addEventListener.bind(document), __AKAN_NATIVE__: native };
  const view = { location: { reload: () => (reloads += 1) } };
  const answer = async () => new Response(null, { status });
  new Function("self", "document", "window", "fetch", "sessionStorage", CSR_GONE_SCRIPT)(
    self,
    document,
    view,
    answer,
    storage ?? window.sessionStorage,
  );
  document.querySelector("script")?.dispatchEvent(new window.Event("error"));
  await Bun.sleep(0);
  return reloads;
};

describe("the first script of a split CSR document", () => {
  test("loads the page again when a deploy took the app's script, one time for each build", async () => {
    const storage = new Window().sessionStorage as unknown as Storage;
    expect(await reloadsAfter({ storage })).toBe(1);
    expect(await reloadsAfter({ storage })).toBe(0);
    expect(await reloadsAfter({ storage, script: `src="${entry.replace("entry0", "entry1")}"` })).toBe(1);
  });

  test("leaves the page alone for a server that is down, another script, and in a native app", async () => {
    expect(await reloadsAfter({ status: 503 })).toBe(0);
    expect(await reloadsAfter({ script: `src="${entry}" async` })).toBe(0);
    expect(await reloadsAfter({ script: 'src="https://example.com/widget.js"' })).toBe(0);
    expect(await reloadsAfter({ native: { platform: "ios" } })).toBe(0);
  });
});
