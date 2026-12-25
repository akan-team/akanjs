import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as userSpec from "@libs/shared/lib/user/user.signal.spec";
import type { SerAccount } from "@libs/shared/srvkit";
import { dayjs, getApiPrefix } from "akanjs/base";
import { RemoteError, RemoteFetch, RemoteOAuth } from "akanjs/server";
import { getLiveService, getOrSetupSignalTestFetch } from "akanjs/test";
import { inOneMoment } from "../../srvkit/oneMoment.spec";

import type * as srv from "../srv";
import { RemoteService } from "./remote.service";

interface Connection {
  sessionId: string;
  clientName: string;
}

// The test server is both ends: the app whose agent calls out, and the other server it connects to.
describe("Remote Signal", () => {
  let owner: userSpec.UserAgent, other: userSpec.UserAgent;
  let base = "";
  let service: RemoteService;
  let account: SerAccount;

  const liveService = async () => {
    const { listConnections } = RemoteService.prototype;
    const reached: { service?: RemoteService } = {};
    RemoteService.prototype.listConnections = async function (this: RemoteService, ...args) {
      reached.service = this;
      return await listConnections.apply(this, args);
    };
    try {
      await owner.fetch.listRemoteConnections();
    } finally {
      RemoteService.prototype.listConnections = listConnections;
    }
    return reached.service as RemoteService;
  };
  // What the person does in the window that opened: reach the other server's consent page signed in, and approve.
  const signInAt = async (authorizeUrl: string, jwt: string, decision = "approveOAuthConsent") => {
    const headers = { authorization: `Bearer ${jwt}` };
    const asked = await fetch(authorizeUrl, { redirect: "manual", headers });
    const requestId = new URL(asked.headers.get("location") ?? "", base).searchParams.get("request") ?? "";
    const decided = await fetch(`${base}${getApiPrefix()}/${decision}/${requestId}`, {
      method: "POST",
      redirect: "manual",
      headers,
    });
    return new URL(decided.headers.get("location") ?? "");
  };
  const grantedApps = async (jwt: string) =>
    (await (
      await fetch(`${base}${getApiPrefix()}/listOAuthConnections`, { headers: { authorization: `Bearer ${jwt}` } })
    ).json()) as Connection[];
  const sourceOf = (as: SerAccount = account) =>
    service.sources(as, [{ name: "self", url: base, description: "This server." }])[0];
  const keyOf = () => `${owner.user.id} ${base}/mcp`;
  const sealedAt = (field: string) => [owner.user.id, `${base}/mcp`, field];

  beforeAll(async () => {
    await getOrSetupSignalTestFetch();
    owner = await userSpec.getUserAgentWithPassword();
    other = await userSpec.getUserAgentWithPassword();
    base = `http://localhost:${process.env.PORT}`;
    service = await liveService();
    account = { self: { id: owner.user.id } } as unknown as SerAccount;
  });

  it("connects nothing until the app turns it on", async () => {
    expect(service.remoteOption.enabled).toBe(false);
    await expect(other.fetch.connectRemote(base)).rejects.toThrow(/remote\.error\.disabled/);
    Object.assign(service.remoteOption, { enabled: true });
  });

  it("refuses an address that is no https URL, and a private one unless the app allows it", async () => {
    await expect(other.fetch.connectRemote("ftp://files.example.com")).rejects.toThrow(/remote\.error\.urlRejected/);
    const { fetcher } = service.remoteOption;
    Object.assign(service.remoteOption, { fetcher: new RemoteFetch() });
    await expect(other.fetch.connectRemote(base)).rejects.toThrow(/remote\.error\.urlRejected/);
    await expect(other.fetch.connectRemote("https://127.0.0.1")).rejects.toThrow(/remote\.error\.urlRejected/);
    Object.assign(service.remoteOption, { fetcher, allowUrl: (url: URL) => url.hostname !== "blocked.example.com" });
    await expect(other.fetch.connectRemote("https://blocked.example.com")).rejects.toThrow(
      /remote\.error\.urlRejected/,
    );
  });

  it("reads the MCP address a server names as its own, keeps it, and names none for a refused address", async () => {
    const resource = await service.resourceOf(base);
    expect(resource).toBe(`${base}/mcp`);
    const { fetcher } = service.remoteOption;
    Object.assign(service.remoteOption, { fetcher: new RemoteFetch() });
    try {
      expect(await service.resourceOf(base)).toBe(resource);
      expect(await service.resourceOf(`${base}/elsewhere`)).toBeNull();
    } finally {
      Object.assign(service.remoteOption, { fetcher });
    }
  });

  it("sends the person to the other server's sign-in, registered as this app with a secret", async () => {
    const authorizeUrl = new URL(await owner.fetch.connectRemote(base));
    expect(`${authorizeUrl.origin}${authorizeUrl.pathname}`).toBe(`${base}/oauth/authorize`);
    expect(authorizeUrl.searchParams.get("redirect_uri")).toBe(`${base}/remote/callback`);
    expect(authorizeUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorizeUrl.searchParams.get("resource")).toBe(`${base}/mcp`);
    const again = new URL(await owner.fetch.connectRemote(base));
    expect(again.searchParams.get("client_id")).toBe(authorizeUrl.searchParams.get("client_id"));
    expect(again.searchParams.get("state")).not.toBe(authorizeUrl.searchParams.get("state"));
  });

  it("registers again when the stored registration's secret no longer opens, and keeps a public one", async () => {
    const [registrationKey] = await service.clients.keys();
    const registered = registrationKey ? await service.clients.get(registrationKey) : undefined;
    if (!registrationKey || !registered) throw new Error("the registration is missing");
    const clientIdOf = async () => new URL(await other.fetch.connectRemote(base)).searchParams.get("client_id");
    try {
      const moved = service.remoteOption.vault.seal("secret-1", ["elsewhere", "clientSecret"]);
      await service.clients.set(
        registrationKey,
        JSON.stringify({ clientId: "unopenable-client", clientSecret: moved }),
      );
      const renewed = await clientIdOf();
      expect(renewed).not.toBe("unopenable-client");
      expect(await service.clients.get(registrationKey)).not.toContain("unopenable-client");
      await service.clients.set(registrationKey, JSON.stringify({ clientId: "public-client", clientSecret: "" }));
      expect(await clientIdOf()).toBe("public-client");
    } finally {
      await service.clients.set(registrationKey, registered);
    }
  });

  it("answers a sign-in once, and only to the account that started it", async () => {
    const callback = await signInAt(await owner.fetch.connectRemote(base), owner.accessToken.jwt);
    const state = callback.searchParams.get("state") ?? "";
    const code = callback.searchParams.get("code") ?? "";
    await expect(other.fetch.completeRemoteConnection(state, code, base)).rejects.toThrow(
      /authorizationBoundToAnotherAccount/,
    );
    await expect(owner.fetch.completeRemoteConnection(state, code, base)).rejects.toThrow(/authorizationNotFound/);
    expect(await owner.fetch.listRemoteConnections()).toEqual([]);
  });

  it("refuses a sign-in answered after its lifetime", async () => {
    const { authorizationMinutes } = service;
    Object.assign(service, { authorizationMinutes: 0.002 });
    try {
      const callback = await signInAt(await owner.fetch.connectRemote(base), owner.accessToken.jwt);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await expect(
        owner.fetch.completeRemoteConnection(
          callback.searchParams.get("state") ?? "",
          callback.searchParams.get("code") ?? "",
          callback.searchParams.get("iss"),
        ),
      ).rejects.toThrow(/authorizationNotFound/);
    } finally {
      Object.assign(service, { authorizationMinutes });
    }
    expect(await owner.fetch.listRemoteConnections()).toEqual([]);
  });

  it("refuses an answer from another authorization server, and one with no code", async () => {
    const mixed = await signInAt(await owner.fetch.connectRemote(base), owner.accessToken.jwt);
    const state = mixed.searchParams.get("state") ?? "";
    await expect(
      owner.fetch.completeRemoteConnection(state, mixed.searchParams.get("code") ?? "", "https://evil.example.net"),
    ).rejects.toThrow(/issuerMismatch/);
    const denied = await signInAt(await owner.fetch.connectRemote(base), owner.accessToken.jwt, "denyOAuthConsent");
    expect(denied.searchParams.get("error")).toBe("access_denied");
    await expect(
      owner.fetch.completeRemoteConnection(denied.searchParams.get("state") ?? "", "", base),
    ).rejects.toThrow(/authorizationRefused/);
  });

  it("refuses an answer that leaves out the iss its server's metadata promises, which one that promises none may", async () => {
    const answered = async (sendsIss: boolean) => {
      const callback = await signInAt(await service.connect(account, base), owner.accessToken.jwt);
      const state = callback.searchParams.get("state") ?? "";
      const pending = await service.authorizations.get(state);
      if (!pending) throw new Error("the sign-in is missing");
      expect(pending.sendsIss).toBe(true);
      if (!sendsIss) await service.authorizations.set(state, Object.assign(pending, { sendsIss }));
      return await service.complete(account, { state, code: callback.searchParams.get("code") ?? "", iss: null });
    };
    await expect(answered(true)).rejects.toThrow(/issuerMismatch/);
    expect((await answered(false)).url).toBe(`${base}/mcp`);
    expect(await service.disconnect(account, base)).toBe(true);
  });

  describe("when the other server has forgotten this app", () => {
    const clientIdOf = (authorizeUrl: string) => new URL(authorizeUrl).searchParams.get("client_id") ?? "";
    const connected = async () => {
      const callback = await signInAt(await service.connect(account, base), owner.accessToken.jwt);
      const [state, code, iss] = ["state", "code", "iss"].map((name) => callback.searchParams.get(name) ?? "");
      return { state: state ?? "", code: code ?? "", iss };
    };
    const forget = async (clientId: string) => {
      await getLiveService<srv.OauthService>("oauth").clients.delete(clientId);
    };
    const registration = async () => {
      const [key = ""] = await service.clients.keys();
      const stored = await service.clients.get(key);
      return { key, stored: stored ? (JSON.parse(stored) as { clientId: string; registeredAt?: number }) : null };
    };
    const showsConsent = async (authorizeUrl: string) =>
      (await fetch(authorizeUrl, { redirect: "manual", headers: { authorization: `Bearer ${owner.accessToken.jwt}` } }))
        .status === 302;

    it("registers anew once a person comes back unanswered, and for nobody else, at most once an hour", async () => {
      const first = await service.connect(account, base);
      expect(await showsConsent(first)).toBe(true);
      await forget(clientIdOf(first));
      const young = await service.connect(account, base);
      expect(clientIdOf(young)).toBe(clientIdOf(first));
      expect(await showsConsent(young)).toBe(false);

      //? As an earlier version stored it, with no time beside it.
      const { key, stored } = await registration();
      const { registeredAt, ...former } = stored ?? { clientId: "" };
      expect(registeredAt).toBeGreaterThan(0);
      await service.clients.set(key, JSON.stringify(former));
      const stranger = { self: { id: other.user.id } } as unknown as SerAccount;
      expect(clientIdOf(await service.connect(stranger, base))).toBe(clientIdOf(first));
      const anew = await service.connect(account, base);
      expect(clientIdOf(anew)).not.toBe(clientIdOf(first));
      expect(await showsConsent(anew)).toBe(true);
      expect(clientIdOf(await service.connect(account, base))).toBe(clientIdOf(anew));
      expect(clientIdOf(await service.connect(stranger, base))).toBe(clientIdOf(anew));
    });

    it("keeps the registration it has when the other server takes no new one", async () => {
      const { key, stored } = await registration();
      await service.clients.set(key, JSON.stringify({ ...stored, registeredAt: undefined }));
      const register = spyOn(RemoteOAuth, "register").mockImplementation(async () => {
        throw new RemoteError("remoteOAuth", "refused the client registration.", { status: 429 });
      });
      try {
        await service.connect(account, base);
        expect(clientIdOf(await service.connect(account, base))).toBe(stored?.clientId ?? "none");
        expect(register).toHaveBeenCalled();
      } finally {
        register.mockRestore();
      }
    });

    it("keeps a registration whose sign-ins are answered, however old", async () => {
      await service.complete(account, await connected());
      const { key, stored } = await registration();
      await service.clients.set(key, JSON.stringify({ ...stored, registeredAt: undefined }));
      for (let nth = 0; nth < 3; nth += 1) await service.complete(account, await connected());
      expect((await registration()).stored?.clientId).toBe(stored?.clientId ?? "none");
      expect(await service.disconnect(account, base)).toBe(true);
    });

    it("drops the registration a token request is refused for, on a sign-in and on a renewal", async () => {
      const answer = await connected();
      await forget((await registration()).stored?.clientId ?? "");
      await expect(service.complete(account, answer)).rejects.toThrow(/signInRefused/);
      expect((await registration()).stored).toBeNull();

      await service.complete(account, await connected());
      await forget((await registration()).stored?.clientId ?? "");
      const grant = await service.grants.get(keyOf());
      if (!grant) throw new Error("the connection is missing");
      expect(grant.issuer).toBe(base);
      grant.accessExpiresAt = dayjs().subtract(1, "minute");
      await service.grants.set(keyOf(), grant);
      expect(await sourceOf().list()).toBeNull();
      expect((await registration()).stored).toBeNull();
      expect(await showsConsent(await service.connect(account, base))).toBe(true);
    });

    it("leaves a registration made since alone, and any over a refusal that names no client", async () => {
      const stale = await connected();
      const { key, stored } = await registration();
      await forget(stored?.clientId ?? "");
      await service.clients.set(key, JSON.stringify({ clientId: "made-since", clientSecret: "" }));
      await expect(service.complete(account, stale)).rejects.toThrow(/signInRefused/);
      expect((await registration()).stored?.clientId).toBe("made-since");
      await service.clients.delete(key);
      const spent = await connected();
      await expect(service.complete(account, { ...spent, code: "no-such-code" })).rejects.toThrow(/signInRefused/);
      expect((await registration()).stored).not.toBeNull();
    });
  });

  it("connects, and lists the connection without anything a caller could act with", async () => {
    expect(await sourceOf().list()).toBeNull();
    const callback = await signInAt(await owner.fetch.connectRemote(base), owner.accessToken.jwt);
    const connection = await owner.fetch.completeRemoteConnection(
      callback.searchParams.get("state") ?? "",
      callback.searchParams.get("code") ?? "",
      callback.searchParams.get("iss"),
    );
    expect(connection.url).toBe(`${base}/mcp`);
    const listed = await owner.fetch.listRemoteConnections();
    expect(listed.map(({ url, host }) => ({ url, host }))).toEqual([{ url: `${base}/mcp`, host: new URL(base).host }]);
    expect(JSON.stringify(listed)).not.toMatch(/access|refresh|secret|clientId/i);
    expect(await other.fetch.listRemoteConnections()).toEqual([]);
    const stored = await service.grants.get(keyOf());
    const token = service.remoteOption.vault.open(stored?.access ?? "", sealedAt("access"));
    expect(token).toContain("eyJ");
    expect(stored?.access).not.toContain(token);
    expect(service.remoteOption.vault.open(stored?.access ?? "", [other.user.id, `${base}/mcp`, "access"])).toBe("");
    expect(service.remoteOption.vault.open(stored?.access ?? "", sealedAt("refresh"))).toBe("");
    expect(
      (await grantedApps(owner.accessToken.jwt)).some((app) => app.clientName === service.remoteOption.clientName),
    ).toBe(true);
  });

  it("lists and calls the other server's tools as the connected user's agent", async () => {
    const source = sourceOf();
    const tools = (await source.list()) ?? [];
    expect(tools.length).toBeGreaterThan(0);
    const names = tools.map((tool) => tool.name);
    for (const hidden of ["connectRemote", "disconnectRemote", "listRemoteConnections", "listOAuthConnections"])
      expect(names).not.toContain(hidden);
    const unknown = await source.call("noSuchTool", {});
    expect(unknown.code).toBe("unknownTool");
    expect(await owner.fetch.remoteScreen(base, "noSuchTool", "{}")).toBe("");
    await expect(owner.fetch.remoteScreen(base, "noSuchTool", "[1]")).rejects.toThrow(/badArguments/);
    expect(await other.fetch.remoteScreen(base, "noSuchTool", "{}")).toBe("");
    expect(await owner.fetch.remoteView(base, "ui://nowhere/apps/none")).toBe("");
    await expect(owner.fetch.callRemoteView(base, "noSuchTool", "{}")).rejects.toThrow(/viewCallRefused/);
    await expect(other.fetch.callRemoteView(base, names[0] ?? "", "{}")).rejects.toThrow(/viewCallRefused/);
    const relayed = JSON.parse(await owner.fetch.callRemoteView(base, names[0] ?? "", "{}")) as { content: unknown[] };
    expect(Array.isArray(relayed.content)).toBe(true);
    expect(await sourceOf({ self: { id: other.user.id } } as unknown as SerAccount).list()).toBeNull();
  });

  it("keeps an agent's own token from connecting or disconnecting a server", async () => {
    const stored = await service.grants.get(keyOf());
    const agentToken = service.remoteOption.vault.open(stored?.access ?? "", sealedAt("access"));
    const asAgent = async (endpoint: string) =>
      await fetch(`${base}${getApiPrefix()}/${endpoint}`, {
        method: "POST",
        headers: { authorization: `Bearer ${agentToken}`, "content-type": "application/json" },
        body: JSON.stringify({ url: base }),
      });
    expect((await asAgent("connectRemote")).status).toBe(403);
    expect((await asAgent("callRemoteView")).status).toBe(403);
    expect((await asAgent("disconnectRemote")).status).toBe(403);
    expect(await owner.fetch.listRemoteConnections()).toHaveLength(1);
  });

  it("renews a lapsed access token, one renewal for callers that ask together", async () => {
    const stored = await service.grants.get(keyOf());
    if (!stored) throw new Error("the connection is missing");
    const before = service.remoteOption.vault.open(stored.access, sealedAt("access"));
    stored.accessExpiresAt = dayjs().subtract(1, "minute");
    await service.grants.set(keyOf(), stored);
    const [first, second] = await Promise.all([sourceOf().list(), sourceOf().list()]);
    expect(first?.length).toBeGreaterThan(0);
    expect(second?.length).toBe(first?.length);
    const after = await service.grants.get(keyOf());
    expect(service.remoteOption.vault.open(after?.access ?? "", sealedAt("access"))).not.toBe(before);
    expect(after?.refresh).not.toBe(stored.refresh);
  });

  it("keeps the connection another instance renewed while this one's renewal was refused", async () => {
    const stored = await service.grants.get(keyOf());
    if (!stored) throw new Error("the connection is missing");
    const { fetcher } = service.remoteOption;
    const answers: ((answer: { status: number; body: unknown }) => void)[] = [];
    const stub = { json: () => new Promise((resolve) => answers.push(resolve)) };
    const rotate = (service as unknown as { rotate: (key: string) => Promise<string | null> }).rotate.bind(service);
    Object.assign(service.remoteOption, { fetcher: stub });
    try {
      const first = rotate(keyOf());
      const second = rotate(keyOf());
      while (answers.length < 2) await new Promise((resolve) => setTimeout(resolve, 5));
      answers[0]?.({ status: 200, body: { access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 } });
      expect(await first).toBe("access-2");
      answers[1]?.({ status: 400, body: { error: "invalid_grant" } });
      expect(await second).toBe("access-2");
    } finally {
      Object.assign(service.remoteOption, { fetcher });
    }
    const after = await service.grants.get(keyOf());
    expect(service.remoteOption.vault.open(after?.refresh ?? "", sealedAt("refresh"))).toBe("refresh-2");
  });

  it("keeps a renewal another instance stores just before this one would close the connection", async () => {
    const renewal = await service.grants.get(keyOf());
    if (!renewal) throw new Error("the connection is missing");
    const { fetcher, vault } = service.remoteOption;
    renewal.access = vault.seal("access-3", sealedAt("access"));
    renewal.refresh = vault.seal("refresh-3", sealedAt("refresh"));
    const refused = { json: async () => ({ status: 400, body: { error: "invalid_grant" } }) };
    let armed = true;
    const racing = {
      seal: (text: string, context: readonly string[]) => vault.seal(text, context),
      open: (sealed: string, context: readonly string[]) => {
        if (!sealed && armed) {
          armed = false;
          void service.grants.set(keyOf(), renewal);
        }
        return vault.open(sealed, context);
      },
    };
    const rotate = (service as unknown as { rotate: (key: string) => Promise<string | null> }).rotate.bind(service);
    Object.assign(service.remoteOption, { fetcher: refused, vault: racing });
    try {
      expect(await rotate(keyOf())).toBe("access-3");
    } finally {
      Object.assign(service.remoteOption, { fetcher, vault });
    }
    expect(armed).toBe(false);
    const after = await service.grants.get(keyOf());
    expect(vault.open(after?.refresh ?? "", sealedAt("refresh"))).toBe("refresh-3");
  });

  it("closes the connection when the other server refuses to renew it", async () => {
    const stored = await service.grants.get(keyOf());
    if (!stored) throw new Error("the connection is missing");
    stored.refresh = service.remoteOption.vault.seal("not-a-refresh-token", sealedAt("refresh"));
    stored.accessExpiresAt = dayjs().subtract(1, "minute");
    await service.grants.set(keyOf(), stored);
    expect(await sourceOf().list()).toBeNull();
    expect(await owner.fetch.listRemoteConnections()).toEqual([]);
  });

  it("hands the grant back on disconnect, so the other server no longer lists this app", async () => {
    const callback = await signInAt(await owner.fetch.connectRemote(base), owner.accessToken.jwt);
    await owner.fetch.completeRemoteConnection(
      callback.searchParams.get("state") ?? "",
      callback.searchParams.get("code") ?? "",
      callback.searchParams.get("iss"),
    );
    const { clientName } = service.remoteOption;
    const live = (await grantedApps(owner.accessToken.jwt)).filter((app) => app.clientName === clientName).length;
    expect(await owner.fetch.disconnectRemote(base)).toBe(true);
    expect(await owner.fetch.disconnectRemote(base)).toBe(false);
    expect(await sourceOf().list()).toBeNull();
    expect((await grantedApps(owner.accessToken.jwt)).filter((app) => app.clientName === clientName)).toHaveLength(
      live - 1,
    );
  });

  it("does not bring back a connection its user ended while its token was being renewed", async () => {
    const callback = await signInAt(await owner.fetch.connectRemote(base), owner.accessToken.jwt);
    await owner.fetch.completeRemoteConnection(
      callback.searchParams.get("state") ?? "",
      callback.searchParams.get("code") ?? "",
      callback.searchParams.get("iss"),
    );
    const { fetcher } = service.remoteOption;
    const answered = Promise.withResolvers<{ status: number; body: unknown }>();
    const asked = Promise.withResolvers<void>();
    const revoked: (string | null)[] = [];
    const stub = {
      parse: (url: string) => fetcher.parse(url),
      json: async () => {
        asked.resolve();
        return await answered.promise;
      },
      send: async (_url: string, { body }: { body: string }) =>
        void revoked.push(new URLSearchParams(body).get("token")),
    };
    const rotate = (service as unknown as { rotate: (key: string) => Promise<string | null> }).rotate.bind(service);
    Object.assign(service.remoteOption, { fetcher: stub });
    try {
      const renewal = rotate(keyOf());
      await asked.promise;
      expect(await owner.fetch.disconnectRemote(base)).toBe(true);
      answered.resolve({
        status: 200,
        body: { access_token: "late", refresh_token: "late-refresh", expires_in: 3600 },
      });
      expect(await renewal).toBeNull();
    } finally {
      Object.assign(service.remoteOption, { fetcher });
    }
    expect(await owner.fetch.listRemoteConnections()).toEqual([]);
    expect(revoked).toHaveLength(2);
    expect(revoked.at(-1)).toBe("late-refresh");
  });

  it("limits how often one account completes, disconnects or lists connections", async () => {
    const caller = await userSpec.getUserAgentWithPassword();
    await inOneMoment(async () => {
      for (let idx = 0; idx < 10; idx++)
        await expect(caller.fetch.completeRemoteConnection("no-such-state", "code", null)).rejects.toThrow(
          /authorizationNotFound/,
        );
      await expect(caller.fetch.completeRemoteConnection("no-such-state", "code", null)).rejects.toThrow(
        /tooManyRequests/,
      );
      for (let idx = 0; idx < 20; idx++) expect(await caller.fetch.disconnectRemote(base)).toBe(false);
      await expect(caller.fetch.disconnectRemote(base)).rejects.toThrow(/tooManyRequests/);
      for (let idx = 0; idx < 60; idx++) expect(await caller.fetch.listRemoteConnections()).toEqual([]);
      await expect(caller.fetch.listRemoteConnections()).rejects.toThrow(/tooManyRequests/);
    });
  });
});
