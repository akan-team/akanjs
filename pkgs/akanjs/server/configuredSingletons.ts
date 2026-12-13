import { type BackendEnv, getEnv } from "akanjs/base";
import { AgentAccounts, AgentMeter, AgentRelayPolicy, LiveRoomLimit } from "akanjs/service";
import { CrossSiteGuard } from "../signal/CrossSiteGuard";
import { EndpointRateLimit } from "../signal/endpointRateLimit";
import { ErrorReporting } from "../signal/errorReporting";
import { AgentRelayAccess } from "../signal/guards";
import type { AkanOption } from "./akanOption";
import { ClientErrorReport } from "./clientErrorReport";
import { SessionRefresh } from "./sessionRefresh";
import { CsrHeadWriter } from "./web/csrHead";

interface ConfiguredSingleton {
  name: string;
  apply: (options: AkanOption[], env: BackendEnv) => void;
}

const eachSet = <Value>(
  options: AkanOption[],
  read: (option: AkanOption) => Value | undefined,
  configure: (value: Value) => void,
) => {
  for (const option of options) {
    const value = read(option);
    if (value !== undefined) configure(value);
  }
};

export class ConfiguredSingletons {
  static readonly all: readonly ConfiguredSingleton[] = [
    {
      name: "AgentRelayAccess",
      apply: (options) => {
        AgentRelayAccess.use(null);
        eachSet(
          options,
          (option) => option.getAgentAccess(),
          (access) => AgentRelayAccess.use(access),
        );
      },
    },
    {
      name: "AgentRelayPolicy",
      apply: (options) => {
        AgentRelayPolicy.use(null);
        eachSet(
          options,
          (option) => option.getAgentRequestPolicy(),
          (policy) => AgentRelayPolicy.use(policy),
        );
      },
    },
    {
      name: "AgentMeter",
      apply: (options) => {
        AgentMeter.use({ usage: null, quota: null, serial: true });
        eachSet(
          options,
          (option) => option.getAgentUsage(),
          (usage) => AgentMeter.use({ usage }),
        );
        eachSet(
          options,
          (option) => option.getAgentQuota(),
          (quota) => AgentMeter.use({ quota }),
        );
      },
    },
    {
      name: "AgentAccounts",
      apply: (options) => {
        AgentAccounts.use(null);
        eachSet(
          options,
          (option) => option.getAgentAccountResolver(),
          (resolver) => AgentAccounts.use(resolver),
        );
      },
    },
    {
      name: "CrossSiteGuard",
      apply: (options) => {
        CrossSiteGuard.reset();
        eachSet(
          options,
          (option) => option.getCrossSite(),
          (crossSite) => CrossSiteGuard.configure(crossSite),
        );
      },
    },
    {
      name: "EndpointRateLimit",
      apply: (options, env) => {
        EndpointRateLimit.reset();
        eachSet(
          options,
          (option) => option.getRateLimit(env),
          (rateLimit) => EndpointRateLimit.configure(rateLimit),
        );
        EndpointRateLimit.applyEnv(process.env.AKAN_RATE_LIMIT, getEnv().environment);
      },
    },
    {
      name: "LiveRoomLimit",
      apply: (options) => {
        LiveRoomLimit.reset();
        eachSet(
          options,
          (option) => option.getLiveRoomLimit(),
          (limit) => LiveRoomLimit.configure(limit),
        );
        LiveRoomLimit.applyEnv();
      },
    },
    {
      name: "SessionRefresh",
      apply: (options) => {
        SessionRefresh.use(null);
        eachSet(
          options,
          (option) => option.getSessionRefresh(),
          (hook) => SessionRefresh.use(hook),
        );
      },
    },
    {
      name: "ErrorReporting",
      apply: (options) => {
        ErrorReporting.use(null);
        eachSet(
          options,
          (option) => option.getErrorReporter(),
          (reporter) => ErrorReporting.use(reporter),
        );
      },
    },
    {
      name: "ClientErrorReport",
      apply: (options) => {
        ClientErrorReport.configure(false);
        eachSet(
          options,
          (option) => option.getClientReport(),
          (setting) => ClientErrorReport.configure(setting),
        );
      },
    },
    {
      name: "CsrHeadWriter",
      apply: (options) => {
        CsrHeadWriter.use(null);
        eachSet(
          options,
          (option) => option.getCsrHead(),
          (hook) => CsrHeadWriter.use(hook),
        );
      },
    },
  ];

  static apply(options: AkanOption[], env: BackendEnv) {
    for (const singleton of ConfiguredSingletons.all) singleton.apply(options, env);
  }
}
