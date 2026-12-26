import { describe, expect, mock, test } from "bun:test";
import { getSelf } from "@libs/shared/webkit";
import { getEnv } from "akanjs/base";
import { setAuth } from "akanjs/client";
import { mount } from "akanjs/test/ui";
import { Initialize } from "./Notification.Zone";

const registered: string[] = [];
const shellToken = { token: "t1", provider: "fcm", platform: "android" };
let hear: ((token: typeof shellToken) => void) | null = null;

Object.assign(globalThis, { __AKAN_NATIVE__: { platform: "android" } });
mock.module("akanjs/client/native/push", () => ({
  push: {
    isSupported: () => true,
    checkPermission: async () => ({ display: "granted" }),
    register: async () => shellToken,
    listen: (_event: "token", listener: NonNullable<typeof hear>) => {
      hear = listener;
      return () => undefined;
    },
  },
}));

const signIn = (id?: string) => {
  const { appName, environment } = getEnv();
  const claims = Buffer.from(JSON.stringify({ appName, environment, self: { id } })).toString("base64url");
  setAuth({ jwt: id ? `h.${claims}.s` : null });
};

const open = async () => {
  registered.length = 0;
  const screen = await mount(<Initialize />, {
    answers: {
      addNotiDeviceTokenOfSelf: ({ token }: { token: string }) => {
        registered.push(`${getSelf()?.id}:${token}`);
        return true;
      },
    },
  });
  const rotate = await screen.waitFor(() => hear);
  return { screen, rotate };
};

describe("Notification.Zone.Initialize", () => {
  test("registers nothing for a guest, and the device once for whoever signs in without a reload", async () => {
    const { screen, rotate } = await open();
    rotate({ ...shellToken, token: "t2" });
    await screen.settle();
    expect(registered).toEqual([]);

    for (const id of ["u1", "u1", undefined, "u2"]) {
      signIn(id);
      await screen.settle();
    }
    expect(registered).toEqual(["u1:t1", "u2:t1"]);
  });

  test("hands on a rotated token of a signed-in member", async () => {
    signIn("u1");
    const { screen, rotate } = await open();
    rotate({ ...shellToken, token: "t2" });
    await screen.settle();
    expect(registered).toEqual(["u1:t1", "u1:t2"]);
  });
});
