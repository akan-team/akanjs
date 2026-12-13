import { describe, expect, test } from "bun:test";
import { LogStreamRoute } from "../logging/logStreamRoute";
import { AppInfo } from "../ops/appInfo";
import { StatusAccess } from "../ops/statusAccess";
import { DevSurfaces } from "./devSurfaces";
import { OperatorRoutes, type OperatorSources } from "./operatorRoutes";

const token = "operator-routes-test-token-0123456789";
const sources = (logs?: OperatorSources["logs"]): OperatorSources => ({
  access: new StatusAccess({ tokens: [token] }),
  health: () => ({ status: "running" }),
  ready: () => ({ ready: true }),
  metrics: () => ({ children: [], metricFamilies: [] }) as ReturnType<OperatorSources["metrics"]>,
  statements: () => ({ statements: [] }),
  info: () => new Response("info"),
  logs,
});
const signedIn = (path: string) =>
  new Request(`http://app.example${path}`, { headers: { authorization: `Bearer ${token}` } });

describe("OperatorRoutes", () => {
  test("names the paths the info and log routes answer on, and every one of them is a production route", () => {
    expect(OperatorRoutes.info).toBe(AppInfo.publicPath);
    expect(OperatorRoutes.logs).toBe(LogStreamRoute.path);
    for (const path of OperatorRoutes.reserved)
      expect([path, DevSurfaces.isProductionRoute(path)]).toEqual([path, true]);
    for (const path of OperatorRoutes.reserved)
      expect([path, DevSurfaces.refusedThroughTunnel(path.replace("/*", "/x"))]).toEqual([
        path,
        path !== "/_akan/bench/ping",
      ]);
  });

  test("mounts every reserved exact path once, the log route only for a process that streams one", () => {
    const exact = OperatorRoutes.reserved.filter((path) => path !== OperatorRoutes.ops);
    const withLogs = OperatorRoutes.table(sources(() => null)).map(([path]) => path);

    expect([...withLogs].sort()).toEqual([...exact].sort());
    expect(OperatorRoutes.table(sources()).map(([path]) => path)).not.toContain(OperatorRoutes.logs);
  });

  test("answers each check through the access it was given, and nothing for a log stream that is not open", async () => {
    const stream = { handle: () => new Response("tail") };
    let open: typeof stream | null = null;
    const routes = new Map(OperatorRoutes.table(sources(() => open)));
    const ask = (path: string, req = signedIn(path)) => routes.get(path)?.(req, "203.0.113.9");

    expect(await ask(OperatorRoutes.health)?.json()).toMatchObject({ status: "running" });
    expect(ask(OperatorRoutes.ready)?.status).toBe(200);
    expect(ask(OperatorRoutes.statements, new Request("http://app.example/"))?.status).toBe(401);
    expect(await ask(OperatorRoutes.info)?.text()).toBe("info");
    expect(await ask(OperatorRoutes.benchPing)?.text()).toBe("ok");
    expect(ask(OperatorRoutes.logs)).toBeNull();
    open = stream;
    expect(await ask(OperatorRoutes.logs)?.text()).toBe("tail");
  });
});
