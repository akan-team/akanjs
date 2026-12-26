import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { McpOAuthClient, type McpOAuthReader } from "./mcpOAuthClient";

const mcpUrl = "https://shop.example.com/mcp";
const metadata = {
  issuer: "https://shop.example.com",
  authorization_endpoint: "https://shop.example.com/oauth/authorize",
  token_endpoint: "https://shop.example.com/oauth/token",
  registration_endpoint: "https://shop.example.com/oauth/register",
  revocation_endpoint: "https://shop.example.com/oauth/revoke",
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["client_secret_post"],
  scopes_supported: ["read", "write"],
};
const readerOf = (documents: Record<string, unknown>) => {
  const asked: string[] = [];
  const reader: McpOAuthReader = {
    read: async (url) => {
      asked.push(url);
      if (!(url in documents)) throw new Error("unreachable");
      return documents[url];
    },
    endpoint: (value) => (value.startsWith("https://") ? value : undefined),
  };
  return { reader, asked };
};
const resourceUrl = "https://shop.example.com/.well-known/oauth-protected-resource/mcp";
const serverUrl = "https://shop.example.com/.well-known/oauth-authorization-server";

describe("McpOAuthClient url lists", () => {
  test("puts the metadata url a challenge names first, ahead of both derived spellings", () => {
    expect(McpOAuthClient.resourceUrls("https://x.dev/mcp", 'Bearer resource_metadata="https://x.dev/custom"')).toEqual(
      [
        "https://x.dev/custom",
        "https://x.dev/.well-known/oauth-protected-resource/mcp",
        "https://x.dev/.well-known/oauth-protected-resource",
      ],
    );
  });

  test("ignores a challenge's metadata url on another origin", () => {
    expect(
      McpOAuthClient.resourceUrls("https://x.dev/mcp", 'Bearer resource_metadata="https://evil.dev/custom"'),
    ).toEqual([
      "https://x.dev/.well-known/oauth-protected-resource/mcp",
      "https://x.dev/.well-known/oauth-protected-resource",
    ]);
  });

  test("inserts the issuer's path after the suffix, as RFC 8414 requires, and lists nothing for a non-url", () => {
    expect(McpOAuthClient.serverUrls("https://x.dev/tenant/a")).toEqual([
      "https://x.dev/.well-known/oauth-authorization-server/tenant/a",
      "https://x.dev/tenant/a/.well-known/openid-configuration",
      "https://x.dev/.well-known/oauth-authorization-server",
    ]);
    expect(McpOAuthClient.serverUrls("not a url")).toEqual([]);
  });
});

describe("McpOAuthClient.discover", () => {
  test("reads the resource document, then the server document of the issuer it names", async () => {
    const { reader } = readerOf({
      [resourceUrl]: {
        resource: mcpUrl,
        authorization_servers: ["https://shop.example.com"],
        scopes_supported: ["read"],
      },
      [serverUrl]: metadata,
    });
    expect(await McpOAuthClient.discover(reader, mcpUrl)).toEqual({
      ok: true,
      server: {
        issuer: "https://shop.example.com",
        authorizationEndpoint: metadata.authorization_endpoint,
        tokenEndpoint: metadata.token_endpoint,
        registrationEndpoint: metadata.registration_endpoint,
        revocationEndpoint: metadata.revocation_endpoint,
        resource: mcpUrl,
        resourceScopes: ["read"],
        scopesSupported: ["read", "write"],
        tokenAuthMethods: ["client_secret_post"],
      },
    });
  });

  test("knows a server that names itself in every answer, and refuses one without its name from that server alone", async () => {
    const sendsIssOf = async (promise: unknown) => {
      const found = await McpOAuthClient.discover(
        readerOf({ [serverUrl]: { ...metadata, authorization_response_iss_parameter_supported: promise } }).reader,
        mcpUrl,
      );
      return found.ok && found.server.sendsIss;
    };
    expect(await sendsIssOf(true)).toBe(true);
    for (const promise of [undefined, false, "true"]) expect(await sendsIssOf(promise)).toBeUndefined();
    const { issuer } = metadata;
    for (const sendsIss of [true, false, undefined]) {
      expect(McpOAuthClient.isAnswerOf({ issuer, sendsIss }, issuer)).toBe(true);
      expect(McpOAuthClient.isAnswerOf({ issuer, sendsIss }, `${issuer}/`)).toBe(false);
      for (const none of [null, undefined, ""])
        expect(McpOAuthClient.isAnswerOf({ issuer, sendsIss }, none)).toBe(!sendsIss);
    }
  });

  test("falls back to the MCP endpoint's origin as issuer when no resource document is published", async () => {
    const { reader } = readerOf({ [serverUrl]: metadata });
    expect(await McpOAuthClient.discover(reader, mcpUrl)).toMatchObject({ ok: true, server: { resource: mcpUrl } });
  });

  test("refuses a resource document naming another resource, before asking any authorization server", async () => {
    for (const resource of ["https://other.example.net/mcp", "https://shop.example.com/admin", "nonsense"]) {
      const { reader, asked } = readerOf({
        [resourceUrl]: { resource, authorization_servers: ["https://shop.example.com"] },
        [serverUrl]: metadata,
      });
      expect(await McpOAuthClient.discover(reader, mcpUrl)).toEqual({ ok: false, refusal: "otherResource" });
      expect(asked).not.toContain(serverUrl);
    }
  });

  test("takes a resource naming the origin or a parent path of the MCP endpoint", async () => {
    for (const resource of ["https://shop.example.com", "https://shop.example.com/", "https://shop.example.com/mcp/"]) {
      const { reader } = readerOf({ [resourceUrl]: { resource }, [serverUrl]: metadata });
      expect(await McpOAuthClient.discover(reader, mcpUrl)).toMatchObject({ ok: true, server: { resource } });
    }
  });

  test("uses no server document whose issuer is not the one asked about", async () => {
    for (const issuer of ["https://evil.example.net", "https://shop.example.com/tenant", undefined]) {
      const { reader } = readerOf({ [serverUrl]: { ...metadata, issuer } });
      expect(await McpOAuthClient.discover(reader, mcpUrl)).toEqual({ ok: false, refusal: "noMetadata" });
    }
    const slashed = readerOf({ [serverUrl]: { ...metadata, issuer: "https://shop.example.com/" } });
    expect(await McpOAuthClient.discover(slashed.reader, mcpUrl)).toMatchObject({ ok: true });
  });

  test("refuses a server without S256 by its issuer, and skips one whose endpoints the caller would not request", async () => {
    const weak = readerOf({ [serverUrl]: { ...metadata, code_challenge_methods_supported: ["plain"] } });
    expect(await McpOAuthClient.discover(weak.reader, mcpUrl)).toEqual({
      ok: false,
      refusal: "noPkceS256",
      issuer: "https://shop.example.com",
    });
    const plain = readerOf({ [serverUrl]: { ...metadata, token_endpoint: "http://shop.example.com/oauth/token" } });
    expect(await McpOAuthClient.discover(plain.reader, mcpUrl)).toEqual({ ok: false, refusal: "noMetadata" });
    const partial = readerOf({ [serverUrl]: { ...metadata, registration_endpoint: "javascript:alert(1)" } });
    const found = await McpOAuthClient.discover(partial.reader, mcpUrl);
    expect(found.ok && "registrationEndpoint" in found.server).toBe(false);
  });
});

describe("McpOAuthClient requests", () => {
  test("writes an RFC 7591 body, naming the application type only when given one", () => {
    const registration = { clientName: "akan", redirectUri: "https://a.dev/cb", authMethod: "none" as const };
    expect(McpOAuthClient.registrationBody(registration)).toEqual({
      client_name: "akan",
      redirect_uris: ["https://a.dev/cb"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
    expect(McpOAuthClient.registrationBody({ ...registration, applicationType: "native" })).toMatchObject({
      application_type: "native",
    });
  });

  test("builds an authorize url carrying the resource, S256 and a scope only when asked for one", () => {
    const server = { authorizationEndpoint: "https://shop.example.com/oauth/authorize?tenant=a", resource: mcpUrl };
    const request = { clientId: "c", redirectUri: "https://a.dev/cb", state: "s", challenge: "ch" };
    const bare = new URL(McpOAuthClient.authorizeUrl(server, request));
    expect(Object.fromEntries(bare.searchParams)).toEqual({
      tenant: "a",
      response_type: "code",
      client_id: "c",
      redirect_uri: "https://a.dev/cb",
      code_challenge: "ch",
      code_challenge_method: "S256",
      state: "s",
      resource: mcpUrl,
    });
    const scoped = new URL(McpOAuthClient.authorizeUrl(server, { ...request, scope: "read write" }));
    expect(scoped.searchParams.get("scope")).toBe("read write");
  });

  test("derives the S256 challenge of its verifier, and a fresh verifier and state each time", async () => {
    const first = await McpOAuthClient.pkce();
    const second = await McpOAuthClient.pkce();
    expect(first.challenge).toBe(createHash("sha256").update(first.verifier).digest("base64url"));
    expect(first.verifier).toMatch(/^[\w-]{43}$/);
    expect(first.state).toMatch(/^[\w-]{32}$/);
    expect(second.verifier).not.toBe(first.verifier);
    expect(second.state).not.toBe(first.state);
  });
});
