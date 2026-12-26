// macOS: Core Bluetooth in the shell (native/desktop/src/bluetooth.rs), with the phones' answers. Windows and Linux have none.
import { defineDesktopPlugin, type DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { BluetoothPage } from "./bluetoothPage.ts";
import { ComputerRadio } from "./computerRadio.ts";
import type { BluetoothApi, BluetoothEvents } from "./index.ts";

const FIRST_WINDOW = 1;

export function createDesktopBluetooth() {
  const pages = new Map<number, BluetoothPage>();
  let radio: ComputerRadio | null = null;
  let tellState: ((data: BluetoothEvents["state"]) => void) | null = null;

  const radioOf = (ctx: DesktopContext) => (radio ??= new ComputerRadio(ctx.shell));

  const pageOf = (ctx: DesktopContext): BluetoothPage => {
    const window = ctx.window ?? FIRST_WINDOW;
    const existing = pages.get(window);
    if (existing) return existing;
    const page = new BluetoothPage(radioOf(ctx), (event, data) => void ctx.emit(event, data, { window }));
    pages.set(window, page);
    ctx.document?.own(() => {
      page.leave();
      pages.delete(window);
      if (pages.size === 0) radioOf(ctx).forget();
    });
    return page;
  };

  return defineDesktopPlugin<Omit<BluetoothApi, "pickDevice">, BluetoothEvents>({
    id: "bluetooth",
    setup(ctx) {
      const here = radioOf(ctx);
      ctx.onNativeEvent("bluetooth", (event) =>
        here.heard(event, (on, state) => {
          for (const page of [...pages.values()]) page.hub.radio(on);
          if (state) tellState?.({ state });
        }),
      );
    },
    methods: {
      getState: async (_args, ctx) => ({ state: await radioOf(ctx).state() }),
      startScan: ({ services }, ctx) => pageOf(ctx).scan(services, ctx.signal),
      stopScan: (_args, ctx) => pageOf(ctx).still(),
      connect: ({ id, reconnect }, ctx) => pageOf(ctx).connect(id, reconnect, ctx.signal),
      disconnect: ({ id }, ctx) => pageOf(ctx).hub.disconnect(id),
      read: ({ id, ...of }, ctx) => pageOf(ctx).session(id).read(of),
      write: ({ id, value, response, ...of }, ctx) => pageOf(ctx).session(id).write(of, value, response, ctx.signal),
      subscribe: ({ id, ...of }, ctx) => pageOf(ctx).session(id).subscribe(of),
      unsubscribe: async ({ id, ...of }, ctx) => await pageOf(ctx).hub.session(id)?.unsubscribe(of),
    },
    events: {
      state(emit, ctx) {
        tellState = emit;
        radioOf(ctx)
          .watch()
          .catch((error: unknown) => console.warn("[akan-native] bluetooth: the state is not watched", error));
        return () => {
          tellState = null;
        };
      },
      devices: () => () => {},
      scanError: () => () => {},
      connection: () => () => {},
      values: () => () => {},
    },
  });
}

export default createDesktopBluetooth();
