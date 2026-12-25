import { describe, expect, test } from "bun:test";
import path from "node:path";
import type { BaseBuildArtifact } from "../buildArtifact";
import { RscWorker } from "../web/rscWorkerHost";
import { renderPastFirstByte } from "./rscWorkerFirstByte.fixture";

interface Rendered {
  status: number | "not-found" | "redirect";
  body: string;
  lateNotFound: boolean;
}

const notFoundErrorRow = /^[0-9a-z]+:E\{[^\n]*AKAN_NOT_FOUND/m;

const withNotFoundWorker = async (
  run: (render: (url: string, headers?: Record<string, string>) => Promise<Rendered>) => Promise<void>,
) => {
  const vars: Record<string, string> = {
    AKAN_RSC_WORKER_PATH: path.join(import.meta.dir, "rscWorker.tsx"),
    AKAN_PUBLIC_APP_NAME: "notfound",
    AKAN_PUBLIC_REPO_NAME: "akanjs",
    AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
  };
  const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
  Object.assign(process.env, vars);
  const segmentOutlet = "pkgs/akanjs/server/browser/rscSegmentOutlet.tsx";
  const rsc = new RscWorker({
    pagesBundlePath: path.join(import.meta.dir, "rscWorkerNotFound.fixture.tsx"),
    pagesBundleBuildId: 1,
    rscRuntimeClientManifest: {
      [`${segmentOutlet}#AkanSegmentOutlet`]: { id: segmentOutlet, chunks: [], name: "AkanSegmentOutlet" },
      [`${segmentOutlet}#AkanRouteHead`]: { id: segmentOutlet, chunks: [], name: "AkanRouteHead" },
    },
  } as unknown as BaseBuildArtifact);
  try {
    await rsc.ready;
    await run(async (url, headers = {}) => {
      const result = await rsc.renderWithMeta(new Request(url, { headers }));
      if (result.type === "not-found") return { status: "not-found", body: "", lateNotFound: false };
      if (result.type === "redirect") return { status: "redirect", body: result.location, lateNotFound: false };
      const body = await new Response(result.stream).text();
      return { status: result.status ?? 200, body, lateNotFound: (await result.lateControl)?.type === "not-found" };
    });
  } finally {
    rsc.kill();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

describe("RscWorker not-found raised by a route", () => {
  test("answers a path value the type refuses with 404 and the layout's NotFound before any byte", async () => {
    await withNotFoundWorker(async (render) => {
      const refused = await render("http://localhost/en/drawing/not-an-id");
      expect(refused.status).toBe(404);
      expect(refused.body).toContain("root missing");
      expect(refused.body).not.toMatch(notFoundErrorRow);

      const broken = await render("http://localhost/en/drawing/%E0%A4%A");
      expect(broken.status).toBe(404);
      expect(broken.body).toContain("root missing /en/drawing/%E0%A4%A");

      const accepted = await render("http://localhost/en/drawing/1234567890abcdef12345678");
      expect(accepted.status).toBe(200);
      expect(accepted.body).toContain("drawing 1234567890abcdef12345678");
    });
  }, 20_000);

  test("renders the nearest layout's NotFound for router.notFound(), sync or after an await", async () => {
    await withNotFoundWorker(async (render) => {
      for (const url of [
        "http://localhost/en/nfprobesync",
        "http://localhost/en/nfprobe",
        "http://localhost/en/docs/gone",
      ]) {
        const rendered = await render(url);
        expect(rendered.body).toContain("root missing");
        expect(rendered.body).not.toMatch(notFoundErrorRow);
        expect(rendered.status === 404 || rendered.lateNotFound).toBe(true);
      }
    });
  }, 20_000);
});

describe("RscWorker not-found raised by a head", () => {
  test("renders the layout's NotFound under the layouts' head, whether a page's or a layout's head raised it", async () => {
    await withNotFoundWorker(async (render) => {
      for (const [url, pathname] of [
        ["http://localhost/en/titled/headgone", "/en/titled/headgone"],
        ["http://localhost/en/shelf/gone", "/en/shelf/gone"],
      ] as const) {
        const rendered = await render(url);
        expect(rendered.status).toBe(404);
        expect(rendered.body).toContain(`root missing ${pathname}`);
        expect(rendered.body).not.toContain("off the flight path");
      }
      expect((await render("http://localhost/en/titled/headgone")).body).toContain("Titled Layout");

      const bodyRefused = await render("http://localhost/en/titled/gone");
      expect(bodyRefused.body).toContain("Titled Layout");
      expect(bodyRefused.body).not.toContain("Gone Title");

      const shelf = await render("http://localhost/en/shelf/open");
      expect(shelf.status).toBe(200);
      expect(shelf.body).toContain("shelf open");
    });
  }, 20_000);
});

describe("RscWorker route guards", () => {
  test("answer a refusal before any byte, a leaked 403 as the layout's NotFound, and let the admitted render", async () => {
    await withNotFoundWorker(async (render) => {
      const admitted = await render("http://localhost/en/guarded/mine", { "x-signed-in": "yes" });
      expect(admitted.status).toBe(200);
      expect(admitted.body).toContain("item mine");

      const leaked = await render("http://localhost/en/guarded/other", { "x-signed-in": "yes" });
      expect(leaked.status).toBe(404);
      expect(leaked.body).toContain("root missing /en/guarded/other");
      expect(leaked.body).not.toContain("guarded:");
    });
  }, 20_000);
});

describe("RscWorker not-found under a guarded layout", () => {
  test("is the guard's answer for a visitor it refuses, a bad path value and an unmatched path alike", async () => {
    await withNotFoundWorker(async (render) => {
      for (const url of ["http://localhost/en/vault/not-an-id", "http://localhost/en/vault/no/such"]) {
        expect(await render(url)).toMatchObject({ status: "redirect", body: "/en/signin" });
        const admitted = await render(url, { "x-signed-in": "yes" });
        expect(admitted.status).toBe(404);
        expect(admitted.body).toContain("vault missing");
      }
    });
  }, 20_000);
});

describe("RscWorker not-found while a layout still renders", () => {
  test("stays a 404, not the abort of the render it cancelled", async () => {
    await withNotFoundWorker(async (render) => {
      const rendered = await render("http://localhost/en/pending/gone");
      expect(rendered.status).toBe(404);
      expect(rendered.body).toContain("root missing");
      expect(rendered.body).not.toContain("aborted by the server");
    });
  }, 20_000);
});

describe("RscWorker fallback document request scope", () => {
  test("renders a fallback raised before any byte under its own request while another render is in flight", async () => {
    await withNotFoundWorker(async (render) => {
      const slow = render("http://localhost/en/slowread", { cookie: "theme=bee", "x-base-path": "bee" });
      await Bun.sleep(200);
      const refused = await render("http://localhost/en/drawing/not-an-id", {
        cookie: "theme=ant",
        "x-base-path": "ant",
      });
      const slowRendered = await slow;

      expect(refused.status).toBe(404);
      expect(refused.body).toContain("root missing /en/drawing/not-an-id theme=ant base=ant");
      expect(slowRendered.body).toContain("slow theme=bee base=bee");
    });
  }, 20_000);
});

describe("RscWorker render request scope", () => {
  test("reads each render's own request after an await and inside a streamed boundary", async () => {
    await withNotFoundWorker(async (render) => {
      for (const [route, text] of [
        ["afterawait", "after"],
        ["streamed", "streamed"],
      ] as const) {
        const ant = render(`http://localhost/en/${route}`, { cookie: "theme=ant", "x-base-path": "ant" });
        await Bun.sleep(100);
        const bee = render(`http://localhost/en/${route}`, { cookie: "theme=bee", "x-base-path": "bee" });
        const [antRendered, beeRendered] = await Promise.all([ant, bee]);

        expect(antRendered.body).toContain(`${text} theme=ant base=ant`);
        expect(beeRendered.body).toContain(`${text} theme=bee base=bee`);
      }
    });
  }, 20_000);
});

describe("RscWorker redirect raised by a route", () => {
  test("is a real redirect when the body awaited no I/O first, a layout's or a guard's included, and a late one after it", async () => {
    const vars: Record<string, string> = {
      AKAN_RSC_WORKER_PATH: path.join(import.meta.dir, "rscWorker.tsx"),
      AKAN_PUBLIC_APP_NAME: "notfound",
      AKAN_PUBLIC_REPO_NAME: "akanjs",
      AKAN_PUBLIC_SERVE_DOMAIN: "localhost",
    };
    const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
    Object.assign(process.env, vars);
    const segmentOutlet = "pkgs/akanjs/server/browser/rscSegmentOutlet.tsx";
    const rsc = new RscWorker({
      pagesBundlePath: path.join(import.meta.dir, "rscWorkerNotFound.fixture.tsx"),
      pagesBundleBuildId: 1,
      rscRuntimeClientManifest: {
        [`${segmentOutlet}#AkanSegmentOutlet`]: { id: segmentOutlet, chunks: [], name: "AkanSegmentOutlet" },
        [`${segmentOutlet}#AkanRouteHead`]: { id: segmentOutlet, chunks: [], name: "AkanRouteHead" },
      },
    } as unknown as BaseBuildArtifact);
    try {
      await rsc.ready;
      for (const [route, location] of [
        ["rdsync", "/en/target"],
        ["rdresolved", "/en/target"],
        ["gate/inner", "/en/signin"],
        ["pending/moved", "/en/target"],
        ["guarded/mine", "/en/signin"],
      ] as const) {
        const result = await rsc.renderWithMeta(new Request(`http://localhost/en/${route}`));
        expect(result).toMatchObject({ type: "redirect", location, status: 307 });
      }
      const late = await renderPastFirstByte(rsc, "rdio");
      if (late.type !== "stream") throw new Error(`expected a stream, got ${late.type}`);
      await new Response(late.stream).text();
      expect(await late.lateControl).toMatchObject({ type: "redirect", location: "/en/target" });
    } finally {
      rsc.kill();
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }, 20_000);
});
