import type { DatabaseMode } from "akanjs";
import { INJECT_META } from "akanjs/base";
import { modelNames } from "akanjs/common";
import type { AdaptorCls, InjectInfo, ServiceCls } from "akanjs/service";
import { declaredIndexRefusal, declaredIndexWarning } from "../../service/predefinedAdaptor/sql/declaredIndexRefusal";
import { EndpointInfo } from "../../signal/endpointInfo";
import type { DatabaseModule, ServiceModule } from "../akanLib";
import type { CascadeRunner } from "../resolver";
import { missingHandlerRefusal } from "../resolver/missingHandlerRefusal";
import { modelSchemaOf } from "../resolver/modelSchema";
import { resolveAdaptorHierarchy, resolveServiceHierarchy } from "./resolveHierarchy";
import { reasonMessage } from "./utils";

export interface StartProblem {
  message: string;
  /** The module and the layer that declare what is refused; absent when no one module does. */
  source?: { refName: string; layer: "constant" | "document" | "service" | "signal" };
  /** The start takes it, and a write may fail for it later. */
  isWarning?: boolean;
}

export interface StartCheckProps {
  database: ReadonlyMap<string, DatabaseModule>;
  service: ReadonlyMap<string, ServiceModule>;
  adaptor: Map<string, AdaptorCls>;
  adaptorRole: Map<AdaptorCls, AdaptorCls>;
  cascade: CascadeRunner;
  modes: DatabaseMode[];
}

type InjectSource = { [INJECT_META]?: unknown };

/**
 * What a boot would refuse or warn of, found without booting: nothing is constructed, no `onInit` runs and no `use` is
 * read, so it opens no database, port or outside service. A value only the running app knows (a missing `use`, an env
 * key) stays for the boot to report.
 */
export class StartCheck {
  readonly #props: StartCheckProps;
  readonly #modules: (DatabaseModule | ServiceModule)[];
  readonly #services: Map<string, ServiceCls>;
  readonly #signals: Set<string>;

  constructor(props: StartCheckProps) {
    this.#props = props;
    this.#modules = [...props.service.values(), ...props.database.values()];
    this.#services = new Map(this.#modules.map(({ service: { srv } }) => [srv.refName, srv]));
    this.#signals = new Set(this.#modules.map(({ signal }) => signal.server.refName));
  }

  async problems(): Promise<StartProblem[]> {
    return [
      ...this.#injections(),
      ...this.#handlers(),
      ...this.#cycle(() => resolveAdaptorHierarchy(this.#props.adaptor, this.#props.adaptorRole)),
      ...this.#cycle(() => resolveServiceHierarchy(this.#services)),
      ...this.#props.cascade
        .unmountedTargets()
        .map(({ refName, reason }): StartProblem => ({ message: reason, source: { refName, layer: "constant" } })),
      ...(await this.#indexes()),
    ];
  }

  #cycle(resolve: () => unknown): StartProblem[] {
    try {
      resolve();
      return [];
    } catch (error) {
      return [{ message: reasonMessage(error) }];
    }
  }

  async #indexes(): Promise<StartProblem[]> {
    const problems = await Promise.all(
      [...this.#props.database].map(async ([refName, { constant, database }]): Promise<StartProblem | null> => {
        const declared = [database, modelSchemaOf(constant, database), this.#props.modes] as const;
        const message = await declaredIndexRefusal(...declared);
        if (message) return { message, source: { refName, layer: "document" } };
        const warning = await declaredIndexWarning(...declared);
        return warning ? { message: warning, source: { refName, layer: "constant" }, isWarning: true } : null;
      }),
    );
    return problems.filter((problem) => problem !== null);
  }

  #handlers(): StartProblem[] {
    return this.#modules.flatMap(({ service: { srv }, signal }) => {
      const message = missingHandlerRefusal(EndpointInfo.metaOf(signal.endpoint));
      return message ? [{ message, source: { refName: srv.refName, layer: "signal" } }] : [];
    });
  }

  #injections(): StartProblem[] {
    return this.#modules.flatMap(({ service: { srv }, signal }) => {
      const { internal, endpoint, server } = signal;
      const slices = "slice" in signal ? [signal.slice] : [];
      const refName = srv.refName;
      return [
        ...this.#injectionsOf(srv, { refName, layer: "service" }),
        ...[internal, endpoint, server, ...slices].flatMap((declared) =>
          this.#injectionsOf(declared, { refName, layer: "signal" }),
        ),
      ];
    });
  }

  #injectionsOf(declared: InjectSource, source: NonNullable<StartProblem["source"]>): StartProblem[] {
    return Object.entries((declared[INJECT_META] ?? {}) as Record<string, InjectInfo>).flatMap(([key, info]) => {
      const missing = this.#missing(key, info);
      if (!missing) return [];
      return [{ message: `The ${source.layer} of "${source.refName}" injects "${key}", but ${missing}`, source }];
    });
  }

  #missing(key: string, info: InjectInfo) {
    if (info.type === "service") {
      if (!key.endsWith("Service")) return `a service is injected under a key that ends with "Service"`;
      return this.#services.has(key.slice(0, -"Service".length)) ? null : "this app mounts no such service";
    }
    if (info.type === "signal") {
      if (!key.endsWith("Signal")) return `a signal is injected under a key that ends with "Signal"`;
      return this.#signals.has(key) ? null : "this app mounts no such signal";
    }
    if (info.type !== "database") return null;
    return this.#props.adaptor.has(modelNames(info.parentRefName).modelModel) ? null : "this app mounts no such model";
  }
}
