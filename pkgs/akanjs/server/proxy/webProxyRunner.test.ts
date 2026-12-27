import { describe, expect, test } from "bun:test";
import { AkanResponse, type WebProxyReturn } from "./types";
import { WebProxyRunner } from "./webProxyRunner";

describe("WebProxyRunner", () => {
  test("matches default document requests and applies next header mutations", async () => {
    class AddHeaderProxy {
      static refName = "addHeader";
      use(request: Bun.BunRequest) {
        return AkanResponse.next({ request: { headers: { ...Object.fromEntries(request.headers), "x-proxy": "1" } } });
      }
    }
    const request = new Request("http://localhost/dashboard") as Request & { params?: Record<string, string> };
    request.params = { lang: "ko" };
    const result = await new WebProxyRunner([AddHeaderProxy]).run(request);

    expect(result.response).toBeUndefined();
    expect(result.request.headers.get("x-proxy")).toBe("1");
    expect((result.request as Request & { params?: Record<string, string> }).params).toEqual({ lang: "ko" });
  });

  test("skips static/internal paths by default and supports matcher rewrites", async () => {
    const calls: string[] = [];
    class DefaultProxy {
      static refName = "defaultProxy";
      use() {
        calls.push("default");
        return AkanResponse.next();
      }
    }
    class RewriteProxy {
      static refName = "rewriteProxy";
      use() {
        calls.push("rewrite");
        return AkanResponse.rewrite("http://localhost/rewritten");
      }
    }
    const runner = new WebProxyRunner([DefaultProxy, { proxy: RewriteProxy, matcher: /^\/api\// }]);

    const staticResult = await runner.run(new Request("http://localhost/favicon.ico"));
    const share = { method: "POST", body: new FormData() };
    await runner.run(new Request("http://localhost/incoming/_akan/share", share));
    const apiResult = await runner.run(new Request("http://localhost/api/users"));

    expect(staticResult.request.url).toBe("http://localhost/favicon.ico");
    expect(apiResult.request.url).toBe("http://localhost/rewritten");
    expect(calls).toEqual(["default", "rewrite"]);
  });

  test("collects the answer's headers over every proxy that lets the request through", async () => {
    class First {
      static refName = "first";
      use() {
        return AkanResponse.next({
          response: {
            headers: [
              ["Set-Cookie", "a=1"],
              ["Set-Cookie", "b=2"],
              ["Vary", "Cookie"],
              ["X-Team", "first"],
            ],
          },
        });
      }
    }
    class Second {
      static refName = "second";
      use(request: Request) {
        return AkanResponse.rewrite(new URL("/ko", request.url), {
          response: {
            headers: { "Set-Cookie": "c=3", Vary: "Accept-Language", "X-Team": "second", "Content-Length": "1" },
          },
        });
      }
    }
    const { request, response, responseHeaders } = await new WebProxyRunner([First, Second]).run(
      new Request("http://localhost/"),
    );

    expect(response).toBeUndefined();
    expect(request.url).toBe("http://localhost/ko");
    expect(responseHeaders?.getSetCookie()).toEqual(["a=1", "b=2", "c=3"]);
    expect(responseHeaders?.get("vary")).toBe("Cookie, Accept-Language");
    expect(responseHeaders?.get("x-team")).toBe("second");
    expect(responseHeaders?.has("content-length")).toBe(false);
  });

  test("a later proxy's own answer keeps its headers and still carries an earlier one's cookie", async () => {
    class Keep {
      static refName = "keep";
      use() {
        return AkanResponse.next({
          response: { headers: { "Set-Cookie": "a=1", Location: "https://elsewhere.test/", "X-Team": "one" } },
        });
      }
    }
    class Move {
      static refName = "move";
      use() {
        return AkanResponse.redirect("http://localhost/en", 308);
      }
    }
    const { response } = await new WebProxyRunner([Keep, Move]).run(new Request("http://localhost/"));

    expect(response?.status).toBe(308);
    expect(response?.headers.get("location")).toBe("http://localhost/en");
    expect(response?.headers.getSetCookie()).toEqual(["a=1"]);
    expect(response?.headers.get("x-team")).toBe("one");
    expect(response?.headers.get("cache-control")).toBe("private, no-store");
  });

  test("leaves the cookies of a request it lets through as they are", async () => {
    class PassProxy {
      static refName = "pass";
      use(): WebProxyReturn {
        return undefined;
      }
    }
    const runner = new WebProxyRunner([PassProxy]);
    await using server = Bun.serve({
      port: 0,
      routes: {
        "/": async (req) => {
          const { request } = await runner.run(req);
          return Response.json([...(request as Bun.BunRequest).cookies.keys()]);
        },
      },
      error: (error) => new Response(error.name, { status: 500 }),
    });

    const answer = await fetch(server.url, { headers: { cookie: "a=1" } });

    expect(await answer.json()).toEqual(["a"]);
  });

  test("short-circuits when a proxy returns a response", async () => {
    class StopProxy {
      static refName = "stopProxy";
      use() {
        return new Response("blocked", { status: 401 });
      }
    }
    class NeverProxy {
      static refName = "neverProxy";
      use(): WebProxyReturn {
        throw new Error("should not run");
      }
    }

    const result = await new WebProxyRunner([StopProxy, NeverProxy]).run(new Request("http://localhost/private"));

    expect(result.response?.status).toBe(401);
    expect(await result.response?.text()).toBe("blocked");
  });
});
