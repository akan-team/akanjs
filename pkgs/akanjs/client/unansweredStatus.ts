const proxyStatuses = new Set([408, 425, 429, 502, 503, 504]);

/** Whether a status is a proxy's own word for a server that did not answer it, or not yet. */
export const isUnansweredStatus = (status: number): boolean =>
  proxyStatuses.has(status) || (status >= 520 && status <= 530);
