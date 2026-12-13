import type { StatusAccess } from "../ops/statusAccess";

type Client = string | null | undefined;
type Detail<Check extends "health" | "ready" | "metrics" | "statements"> = Parameters<StatusAccess[Check]>[1];

export type OperatorHandler = (req: Request, client: Client) => Response | null;

export interface OperatorSources {
  access: StatusAccess;
  health: Detail<"health">;
  ready: Detail<"ready">;
  metrics: Detail<"metrics">;
  statements: Detail<"statements">;
  info: () => Response;
  logs?: () => { handle(req: Request, client?: string | null): Response } | null | undefined;
}

export class OperatorRoutes {
  static readonly prefixes: readonly string[] = ["/_akan/app", "/_akan/ops"];
  static readonly health = "/_akan/app/health";
  static readonly ready = "/_akan/app/ready";
  static readonly metrics = "/_akan/app/metrics";
  static readonly statements = "/_akan/app/statements";
  static readonly info = "/_akan/app/info";
  static readonly logs = "/_akan/app/logs";
  static readonly ops = "/_akan/ops/*";
  static readonly benchPing = "/_akan/bench/ping";
  static readonly reserved: readonly string[] = [
    OperatorRoutes.health,
    OperatorRoutes.ready,
    OperatorRoutes.metrics,
    OperatorRoutes.statements,
    OperatorRoutes.info,
    OperatorRoutes.logs,
    OperatorRoutes.ops,
    OperatorRoutes.benchPing,
  ];

  static table({ access, health, ready, metrics, statements, info, logs }: OperatorSources) {
    const routes: [string, OperatorHandler][] = [
      [OperatorRoutes.health, (req, client) => access.health(req, health, client)],
      [OperatorRoutes.ready, (req, client) => access.ready(req, ready, client)],
      [OperatorRoutes.metrics, (req, client) => access.metrics(req, metrics, client)],
      [OperatorRoutes.statements, (req, client) => access.statements(req, statements, client)],
      [OperatorRoutes.info, info],
      [OperatorRoutes.benchPing, () => new Response("ok")],
    ];
    if (logs) routes.push([OperatorRoutes.logs, (req, client) => logs()?.handle(req, client) ?? null]);
    return routes;
  }
}
