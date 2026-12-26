export interface SecurityAlertVerdict {
  isAdmitted: boolean;
  heldNum: number;
  crowdedNum: number;
}

interface SecurityAlertSubject {
  user?: string | null;
  admin?: string | null;
  network?: string | null;
}

export class SecurityAlertGate {
  static readonly windowMs = 5 * 60_000;
  static readonly kindPostNum = 5;
  static readonly keptKeyNum = 10_000;
  readonly #sentAt = new Map<string, number>();
  readonly #held = new Map<string, number>();
  readonly #kindPosts = new Map<string, number[]>();
  readonly #crowded = new Map<string, Set<string>>();

  static subjectOf({ user, admin, network }: SecurityAlertSubject) {
    if (admin) return `admin:${admin}`;
    if (user) return `user:${user}`;
    return network ? `net:${network}` : "unknown";
  }

  //? Anyone can raise an alert about a network without signing in, so those are counted apart from real accounts'.
  static laneOf(kind: string, subject: string) {
    return subject.startsWith("user:") || subject.startsWith("admin:") ? kind : `${kind} anonymous`;
  }

  admit(kind: string, subject: string, now: number): SecurityAlertVerdict {
    const key = `${kind} ${subject}`;
    const sentAt = this.#sentAt.get(key);
    const heldNum = this.#held.get(key) ?? 0;
    if (sentAt !== undefined && now - sentAt < SecurityAlertGate.windowMs) {
      this.#held.set(key, heldNum + 1);
      return { isAdmitted: false, heldNum: heldNum + 1, crowdedNum: 0 };
    }
    const lane = SecurityAlertGate.laneOf(kind, subject);
    const posts = (this.#kindPosts.get(lane) ?? []).filter((at) => now - at < SecurityAlertGate.windowMs);
    this.#kindPosts.set(lane, posts);
    const crowded = this.#crowded.get(lane) ?? new Set<string>();
    if (posts.length >= SecurityAlertGate.kindPostNum) {
      crowded.add(subject);
      this.#crowded.set(lane, crowded);
      return { isAdmitted: false, heldNum, crowdedNum: 0 };
    }
    posts.push(now);
    this.#prune(now);
    this.#sentAt.set(key, now);
    this.#held.delete(key);
    crowded.delete(subject);
    this.#crowded.delete(lane);
    return { isAdmitted: true, heldNum, crowdedNum: crowded.size };
  }

  #prune(now: number) {
    if (this.#sentAt.size < SecurityAlertGate.keptKeyNum) return;
    for (const [key, at] of this.#sentAt)
      if (now - at >= SecurityAlertGate.windowMs) {
        this.#sentAt.delete(key);
        this.#held.delete(key);
      }
  }
}
