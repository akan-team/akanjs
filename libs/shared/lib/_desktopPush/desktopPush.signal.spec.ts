import { createOpaqueToken, hashToken } from "@libs/util/srvkit";
import { dayjs } from "akanjs/base";
import { until } from "akanjs/test";

import type * as cnst from "../cnst";

interface Frame {
  type?: string;
  key?: string;
  subscribe?: boolean;
  data?: unknown;
  statusCode?: number;
}

/** What a desktop app does on its connection, written against the frames alone. */
export class TestDesktop {
  readonly deviceKey: string;
  readonly token: string;
  readonly deviceId = crypto.randomUUID();
  readonly userId: string;
  readonly frames: Frame[] = [];
  readonly shown: cnst.DesktopMessage[] = [];
  closed: { code: number; reason: string } | null = null;
  #socket: WebSocket | null = null;

  constructor(userId: string, deviceKey = createOpaqueToken(32)) {
    this.userId = userId;
    this.deviceKey = deviceKey;
    this.token = hashToken(deviceKey);
  }

  get deviceToken() {
    const { token, deviceId } = this;
    return { token, provider: "akan", platform: "macos", deviceId, updatedAt: dayjs() } as const;
  }

  get titles() {
    return this.shown.map(({ title }) => title);
  }

  async open({ port = Number(process.env.PORT), bearer = this.deviceKey }: { port?: number; bearer?: string } = {}) {
    const headers = { authorization: `Bearer ${bearer}` };
    const socket = new WebSocket(`ws://localhost:${port}/api/ws`, { headers } as unknown as string[]);
    this.closed = null;
    socket.addEventListener("message", ({ data }) => this.#hear(JSON.parse(String(data)) as Frame));
    socket.addEventListener("close", ({ code, reason }) => {
      if (this.#socket === socket) this.closed = { code, reason };
    });
    this.#socket = socket;
    await until(() => socket.readyState === WebSocket.OPEN);
    return this;
  }

  #hear(frame: Frame) {
    this.frames.push(frame);
    if (frame.type === "pub") this.#show([frame.data as cnst.DesktopMessage]);
  }

  #show(messages: cnst.DesktopMessage[]) {
    for (const message of messages)
      if (!this.shown.some(({ messageId }) => messageId === message.messageId)) this.shown.push(message);
  }

  async ask(key: string, data: unknown[], subscribe?: boolean) {
    const from = this.frames.length;
    this.#socket?.send(JSON.stringify({ key, data, ...(subscribe === undefined ? {} : { subscribe }) }));
    return await until(() => this.frames.slice(from).find((frame) => frame.type !== "pub"));
  }

  async join(userId = this.userId, token = this.token) {
    return await this.ask("desktopMessages", [userId, token], true);
  }

  async waiting(userId = this.userId, token = this.token) {
    return (await this.ask("waitingDesktopMessages", [userId, token])).data as cnst.DesktopMessage[];
  }

  async confirm(messageIds: string[], userId = this.userId, token = this.token) {
    return (await this.ask("confirmDesktopMessages", [userId, token, messageIds])).data;
  }

  /** Joins, shows what waited and confirms it: the whole of coming back. */
  async comeBack(option: { port?: number } = {}) {
    await this.open(option);
    const { subscribe } = await this.join();
    if (!subscribe) throw new Error("the desktop was not let in");
    const waiting = await this.waiting();
    this.#show(waiting);
    if (waiting.length) await this.confirm(waiting.map(({ messageId }) => messageId));
    return waiting;
  }

  async leave() {
    const socket = this.#socket;
    socket?.close();
    await until(() => !socket || socket.readyState === WebSocket.CLOSED);
  }
}
