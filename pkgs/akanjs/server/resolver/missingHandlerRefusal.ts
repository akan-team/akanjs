import type { EndpointInfo } from "../../signal/endpointInfo";

/** Why a boot refuses a signal whose endpoints lack an `.exec()`, naming each; `null` when it would take them all. */
export const missingHandlerRefusal = (endpointMeta: { [key: string]: EndpointInfo }) => {
  const missing = Object.entries(endpointMeta)
    .filter(([, endpointInfo]) => endpointInfo.lacksExec)
    .map(([key]) => key);
  if (!missing.length) return null;
  return `${missing.join(", ")}: declared with no .exec(). Add the handler; only a pubsub may go without one.`;
};
