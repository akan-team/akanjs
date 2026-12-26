import { getEnv } from "akanjs/base";
import type { ChatMessage, SessionHistory } from "use-agentic";
import { sessionIdentity, sessionPerson } from "../../client/sessionIdentity";
import { pageStorage } from "../../common/pageStorage";

export type PersistOption = boolean | { storage?: "session" | "local"; key?: string };

type Persist = PersistOption | SessionHistory | undefined;

export const isOwnHistory = (persist: Persist): persist is SessionHistory =>
  typeof persist === "object" && typeof (persist as SessionHistory).load === "function";

const transcriptPrefix = () => `akan.agent.${getEnv().appName}`;

const ownerSegment = /^(?:[0-9a-f]{8}|anon)$/;

const namesNoOwner = (raw: string | null) => {
  try {
    const parsed = JSON.parse(raw ?? "") as { owner?: unknown; messages?: unknown } | null;
    return !!parsed && typeof parsed === "object" && parsed.owner === undefined && Array.isArray(parsed.messages);
  } catch {
    return false;
  }
};

//? Default keys read `<prefix>.<owner>[.<zone>]`; another is an app's `persist.key`, dropped only if it predates owners.
export const forgetOtherAccounts = (owner: string) => {
  if (typeof window === "undefined") return;
  const prefix = transcriptPrefix();
  //? The owner a release before 4.0.1 named this account by: its transcripts are this account's still.
  const former = sessionIdentity();
  for (const storage of [pageStorage("localStorage"), pageStorage("sessionStorage")]) {
    if (!storage) continue;
    const isStale = (key: string | null): key is string => {
      if (!key || (key !== prefix && !key.startsWith(`${prefix}.`))) return false;
      const segment = key.slice(prefix.length + 1).split(".")[0] ?? "";
      if (ownerSegment.test(segment)) return segment !== owner;
      return namesNoOwner(storage.getItem(key));
    };
    const stale = Array.from({ length: storage.length }, (_, idx) => storage.key(idx)).filter(isStale);
    for (const key of stale) {
      const own = key.startsWith(`${prefix}.${former}`) ? storage.getItem(key) : null;
      storage.removeItem(key);
      if (own) storage.setItem(key.replace(former, owner), own.replace(former, owner));
    }
  }
};

/** Where a chat's transcript lies in the page's own storage; `null` without `persist`, or with an app's own history. */
export const transcriptPlace = (persist: Persist, pathKey = "") => {
  if (!persist || isOwnHistory(persist) || typeof window === "undefined") return null;
  const option = persist === true ? {} : persist;
  const storage = pageStorage(option.storage === "local" ? "localStorage" : "sessionStorage");
  if (!storage) return null;
  const keyOf = (owner: string) => option.key ?? `${transcriptPrefix()}.${owner}${pathKey ? `.${pathKey}` : ""}`;
  return { storage, keyOf };
};

export interface StoredTranscript {
  v?: number;
  owner?: string;
  messages?: ChatMessage[];
}

//? Security: a transcript holds what the agent read on one account's screens, so another account's is removed here.
export const readTranscript = (
  { storage, keyOf }: NonNullable<ReturnType<typeof transcriptPlace>>,
  owner: string,
): StoredTranscript | null => {
  forgetOtherAccounts(owner);
  const key = keyOf(owner);
  const raw = storage.getItem(key);
  if (!raw) return null;
  const parsed = JSON.parse(raw) as StoredTranscript;
  if (parsed.owner === owner || parsed.owner === sessionIdentity()) return parsed;
  storage.removeItem(key);
  return null;
};

/** What a chat that has no session yet owes the account signed in now: no other account's transcript stays behind. */
export const dropOthersTranscripts = (persist: Persist) => {
  const owner = sessionPerson();
  const place = transcriptPlace(persist);
  try {
    if (place) readTranscript(place, owner);
    else forgetOtherAccounts(owner);
  } catch {}
};
