interface CarriedClientIp {
  ip: string | null;
  trustedHop: boolean;
  /** Set on an in-process agent call alone: the account it was made as, before any middleware has run. */
  agent?: { account: unknown };
}

export const carriedClientIps = new WeakMap<Request, CarriedClientIp>();
