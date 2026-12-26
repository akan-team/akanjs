import type { FetchCaller } from "./fetchCaller";
import type { FetchTarget } from "./fetchTarget";
import type { InflightQueries } from "./inflightQueries";
import type { ErrorConstructor } from "./remoteError";

export interface CallHost {
  readonly target: FetchTarget;
  readonly caller: FetchCaller;
  readonly inflight: InflightQueries;
  readonly ErrorCls?: ErrorConstructor;
}
