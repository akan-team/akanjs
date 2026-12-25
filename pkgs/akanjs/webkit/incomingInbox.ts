import { sessionPerson } from "../client/sessionIdentity";

//? Imported dynamically: a static import puts @akanjs/native/core on every web page that renders `useIncoming`.
const load = async () => (await import("akanjs/client/native/incoming")).incoming;
type Incoming = Awaited<ReturnType<typeof load>>;

/** The inbox of what other apps sent, told who is signed in for as long as somebody watches it. */
export class IncomingInbox {
  /** `onReady` once the account is known, null where no app can send anything; `onChange` for each change after it. */
  static watch({
    onReady,
    onChange,
  }: {
    onReady: (incoming: Incoming | null) => void;
    onChange: (incoming: Incoming) => void;
  }) {
    const watching = new AbortController();
    const start = async () => {
      const incoming = await load();
      if (watching.signal.aborted) return;
      if (!incoming.isSupported("list")) {
        onReady(null);
        return;
      }
      const claim = () => incoming.setAccount({ account: IncomingInbox.#account() });
      window.addEventListener("akan:auth", () => void claim().catch(() => undefined), { signal: watching.signal });
      await claim();
      if (watching.signal.aborted) return;
      incoming.listen("changed", () => onChange(incoming), { signal: watching.signal });
      onReady(incoming);
    };
    void start().catch(() => {
      if (!watching.signal.aborted) onReady(null);
    });
    return () => watching.abort();
  }

  static async done(id: string) {
    await (await load()).done({ id });
  }

  static #account() {
    const person = sessionPerson();
    return person === "anon" ? null : person;
  }
}
