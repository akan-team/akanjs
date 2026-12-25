import { SignalSandbox } from "../signalSandbox";

const registrator = "@happy-dom/global-registrator";

const refuse = (url: string): never => {
  throw new Error(
    `The page reached for ${url}, and a *.ui.test.tsx has no network. Answer an endpoint in mount's options, and any other address with stubOutbound() from akanjs/test.`,
  );
};

class RefusedWebSocket {
  constructor(url: string) {
    refuse(url);
  }
}

/** Puts a document around the test file, ahead of the React and client modules it imports, which read it as they load. */
export const registerPage = async () => {
  try {
    Bun.resolveSync(registrator, import.meta.dir);
  } catch {
    process.stderr.write(
      `A *.ui.test.tsx draws on happy-dom, which is not installed here. Run: bun add -d ${registrator}\n`,
    );
    process.exit(1);
  }
  const { GlobalRegistrator } = await import("@happy-dom/global-registrator");
  if (GlobalRegistrator.isRegistered) return;
  GlobalRegistrator.register({
    url: "http://localhost/",
    settings: {
      //? A link followed or a form sent moves the address, and loads nothing.
      navigation: { disableMainFrameNavigation: true, disableChildPageNavigation: true },
      fetch: {
        interceptor: {
          beforeAsyncRequest: async ({ request }) => {
            if (!/^https?:/.test(request.url)) return;
            const reply = await SignalSandbox.replyOf(request as unknown as Request);
            return (reply ?? refuse(request.url)) as never;
          },
          beforeSyncRequest: ({ request }) => refuse(request.url),
        },
      },
    },
  });
  globalThis.WebSocket = RefusedWebSocket as unknown as typeof WebSocket;
};
