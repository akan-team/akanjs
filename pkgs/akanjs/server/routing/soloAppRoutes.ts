import type { AkanChildRole, AkanMetricFamily, AkanMetricsReport, AkanStatementStat } from "akanjs/service";
import { SignalContext } from "akanjs/signal";
import { RuntimeFamilies } from "../metrics/runtimeFamilies";
import { StatementReport } from "../metrics/statementReport";
import { AppInfo } from "../ops/appInfo";
import type { OpsRoute } from "../ops/opsRoute";
import { StatusAccess } from "../ops/statusAccess";
import type { HttpRoutes } from "../routeTypes";
import type { RscWorkerStatus } from "../web/rscWorkerHost";
import { OperatorRoutes } from "./operatorRoutes";

export interface SoloAppStatus {
  role: AkanChildRole;
  running: boolean;
  status: string;
  port: number | null;
  /** `null` for a process that renders no pages. */
  rscWorker: RscWorkerStatus | null;
  metrics: AkanMetricsReport;
  families?: () => AkanMetricFamily[];
  statements?: () => AkanStatementStat[];
}

// Answers in the gateway's `/_akan/app/*` shape (one-entry `children`) so probes and tooling read one contract.
export const createSoloAppRoutes = (
  read: () => SoloAppStatus,
  logStream: { handle(req: Request, client?: string | null): Response } | null = null,
  ops: OpsRoute | null = null,
  access = StatusAccess.fromEnv(),
): HttpRoutes => {
  const child = () => {
    const { role, running, status, port } = read();
    return {
      idx: 0,
      role,
      status: running ? "healthy" : status,
      ready: running,
      pid: process.pid,
      upstream: { type: "tcp" as const, host: "127.0.0.1", port },
    };
  };
  const readiness = () => {
    const { role, running, status, rscWorker } = read();
    const ready = running && (rscWorker === null || rscWorker === "ready");
    return { ready, pid: process.pid, solo: true, children: [{ idx: 0, role, status, ready, rscWorker }] };
  };
  const table = OperatorRoutes.table({
    access,
    health: () => ({ status: read().status, pid: process.pid, solo: true, children: [child()] }),
    ready: readiness,
    metrics: () => ({
      rooms: 0,
      sockets: 0,
      solo: true,
      gateway: null,
      proxyHop: null,
      children: [{ ...child(), metrics: read().metrics }],
      metricFamilies: [
        ...RuntimeFamilies.process(),
        ...(read().families?.() ?? []),
        ...RuntimeFamilies.rscReadiness([read().rscWorker]),
      ],
    }),
    statements: () => StatementReport.view(read().statements?.() ?? []),
    info: () => AppInfo.handlePublic(),
    logs: logStream ? () => logStream : undefined,
  });
  const notFound = () => new Response("Not Found", { status: 404 });
  return {
    ...Object.fromEntries(
      table.map(([path, handle]) => [
        path,
        { GET: (req: Request) => handle(req, SignalContext.clientIpOf(req)) ?? notFound() },
      ]),
    ),
    ...(ops ? { [OperatorRoutes.ops]: (req: Request) => ops.handle(req, SignalContext.clientIpOf(req)) } : {}),
  };
};
