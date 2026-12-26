import type { KeptEnd } from "./endRules.ts";
import { HOST_PLUGIN } from "./protocol.ts";
import { runtime } from "./runtime.ts";

const ask = async (method: string, args?: object): Promise<unknown> => {
  const rt = runtime();
  const response = await rt.transport?.send({ v: 1, id: ++rt.nextId, plugin: HOST_PLUGIN, method, args });
  return response?.ok ? response.result : undefined;
};

/**
 * Runs of this app that ended badly and that no page has sent yet: its native code crashed, the system ended it for not
 * answering, or a page's own process ended (`EndKind`). The shell keeps each until `runEndsSent`. Empty on the web and in
 * a shell built before this call.
 */
export async function runEnds(): Promise<KeptEnd[]> {
  const told = (await ask("ends")) as { ends?: KeptEnd[] } | undefined;
  return Array.isArray(told?.ends) ? told.ends : [];
}

/** These have gone where the app sends its errors; the same end again is told of a day later at the earliest. */
export async function runEndsSent(ends: readonly KeptEnd[]): Promise<void> {
  await ask("endsSent", { at: ends.map(({ at }) => at) });
}
