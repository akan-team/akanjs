interface CarriedClientIp {
  ip: string | null;
  trustedHop: boolean;
  /** Set on an in-process agent call alone: the account it was made as, before any middleware has run. */
  agent?: { account: unknown };
  /** Set where the server repeats a call it has counted: the caller made one. */
  isCounted?: boolean;
}

export const carriedClientIps = new WeakMap<Request, CarriedClientIp>();
