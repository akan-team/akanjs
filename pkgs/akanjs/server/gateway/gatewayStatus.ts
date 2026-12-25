import type { Logger } from "akanjs/common";
import type { AkanMetricsReport } from "akanjs/service";
import { RuntimeFamilies } from "../metrics/runtimeFamilies";
import { StatementReport } from "../metrics/statementReport";
import { ProcessMetricsCollector } from "../processMetricsCollector";
import type { GatewayAnswers } from "./gatewayAnswers";
import type { GatewayChildren } from "./gatewayChildren";
import type { GatewayConfig } from "./gatewayConfig";
import type { GatewayRooms } from "./gatewayRooms";
import type { OpenRequests } from "./openRequests";

interface GatewayStatusParts {
  config: GatewayConfig;
  children: GatewayChildren;
  rooms: GatewayRooms;
  open: OpenRequests;
  answers: GatewayAnswers;
  logger: Logger;
}

export class GatewayStatus {
  readonly #config: GatewayConfig;
  readonly #children: GatewayChildren;
  readonly #rooms: GatewayRooms;
  readonly #open: OpenRequests;
  readonly #answers: GatewayAnswers;
  readonly #logger: Logger;
  #gatewayMetrics: AkanMetricsReport = {};
  #proxyHopCount = 0;
  #proxyHopSumMs = 0;
  #proxyHopMaxMs = 0;

  constructor({ config, children, rooms, open, answers, logger }: GatewayStatusParts) {
    this.#config = config;
    this.#children = children;
    this.#rooms = rooms;
    this.#open = open;
    this.#answers = answers;
    this.#logger = logger;
  }

  healthStatus() {
    return {
      status: this.#children.stopping ? "stopping" : "running",
      pid: process.pid,
      children: [...this.#children.values()].map((child) => ({
        idx: child.idx,
        role: child.role,
        status: child.status,
        ready: child.ready,
        pid: child.pid,
        upstream: child.upstream,
        restartAttempts: child.restart.attempts,
        restartCount: child.restartCount,
        restartPending: child.restartPending,
        lastExitCode: child.lastExitCode,
        lastRestartAt: child.lastRestartAt,
        lastRestartReason: child.lastRestartReason,
        lastErrorMessage: child.lastErrorMessage,
      })),
    };
  }

  readyStatus() {
    return {
      ready: this.#isReady(),
      pid: process.pid,
      children: [...this.#children.values()].map(({ idx, role, status, ready, rscWorker }) => ({
        idx,
        role,
        status,
        ready,
        rscWorker,
      })),
    };
  }

  //? A batch-only gateway serves no traffic, so its batch replicas are what it waits on, or its rollout never ends.
  #isReady() {
    if (this.#children.stopping) return false;
    if (this.#config.replica.federation + this.#config.replica.all > 0)
      return this.#children.renderingCandidates().length > 0;
    return [...this.#children.values()].some((child) => child.ready && !this.#children.isUnavailable(child));
  }

  metricsStatus() {
    return {
      rooms: this.#rooms.roomCount,
      sockets: this.#rooms.socketCount,
      gateway: this.#gatewayMetrics,
      proxyHop: this.#proxyHopCount
        ? {
            count: this.#proxyHopCount,
            meanMs: Math.round((this.#proxyHopSumMs / this.#proxyHopCount) * 1000) / 1000,
            maxMs: Math.round(this.#proxyHopMaxMs * 1000) / 1000,
          }
        : null,
      children: [...this.#children.values()].map((child) => ({
        idx: child.idx,
        role: child.role,
        metrics: GatewayStatus.#withoutStatements(child.metrics),
        rooms: this.#rooms.roomCountOf(child.idx),
        restartAttempts: child.restart.attempts,
        restartCount: child.restartCount,
        restartPending: child.restartPending,
        lastExitCode: child.lastExitCode,
        lastRestartAt: child.lastRestartAt,
        lastRestartReason: child.lastRestartReason,
      })),
      metricFamilies: [
        ...RuntimeFamilies.process(),
        ...this.#children.metricAggregate.families(),
        ...RuntimeFamilies.rscReadiness(
          [...this.#children.values()]
            .filter((child) => child.role !== "batch")
            .map((child) => (child.ready ? child.rscWorker : (child.rscWorker ?? "starting"))),
        ),
        ...RuntimeFamilies.replicas(
          this.#config.replica.total,
          [...this.#children.values()].filter((child) => child.ready && !this.#children.isUnavailable(child)).length,
        ),
        ...RuntimeFamilies.openRequests(this.#open.count, this.#open.limit),
        ...RuntimeFamilies.sendingAnswers(this.#open.sending),
        this.#answers.family(),
      ],
    };
  }

  static #withoutStatements({ statements: _statements, ...metrics }: AkanMetricsReport): AkanMetricsReport {
    return metrics;
  }

  statementsStatus() {
    const children = [...this.#children.values()];
    return StatementReport.view(StatementReport.merge(children.map((child) => child.metrics.statements)));
  }

  // Upstream round trip as the gateway sees it; proxy overhead = this minus the child's traced handler time.
  recordProxyHop(durationMs: number) {
    this.#proxyHopCount += 1;
    this.#proxyHopSumMs += durationMs;
    this.#proxyHopMaxMs = Math.max(this.#proxyHopMaxMs, durationMs);
  }

  async reportMetrics() {
    this.#gatewayMetrics = await ProcessMetricsCollector.collect({ role: "gateway" });
    if (process.env.AKAN_MEMORY_LOG !== "1") return;
    this.#logger.verbose(
      `memory role=gateway ${ProcessMetricsCollector.format(this.#gatewayMetrics)} children=${this.#children.size}`,
    );
    for (const child of this.#children.values()) {
      if (!child.metrics.rssBytes) continue;
      const rooms = this.#rooms.roomCountOf(child.idx);
      this.#logger.verbose(
        `memory role=${child.role} idx=${child.idx} ${ProcessMetricsCollector.format({
          ...child.metrics,
          pid: child.metrics.pid ?? child.pid,
        })} activeRequests=${child.metrics.activeRequests ?? 0} activeWebSockets=${
          child.metrics.activeWebSockets ?? 0
        } rooms=${rooms} rscPending=${child.metrics.rscPendingRenderCount ?? 0} rscModules=${
          child.metrics.rscLoadedRouteModuleCount ?? 0
        }`,
      );
    }
  }
}
