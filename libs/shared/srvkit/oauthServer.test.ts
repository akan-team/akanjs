import { afterEach, beforeAll, describe, expect, test } from "bun:test";

import { isSameOAuthIssuer, issuerForOAuthResource, oauthResourceResolver, resolveOAuthOptions } from "./oauthServer";

type Options = Parameters<typeof resolveOAuthOptions>[0];

const resolve = (consentPath: string) => resolveOAuthOptions({ oauth: { consentPath } } as unknown as Options);
const initialBasePaths = process.env.AKAN_PUBLIC_BASE_PATHS;

describe("resolveOAuthOptions", () => {
  beforeAll(() => {
    process.env.AKAN_PUBLIC_APP_NAME ??= "shared";
    process.env.AKAN_PUBLIC_REPO_NAME ??= "akanjs";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN ??= "akanjs.com";
    process.env.AKAN_PUBLIC_ENV ??= "local";
  });
  afterEach(() => {
    if (initialBasePaths === undefined) delete process.env.AKAN_PUBLIC_BASE_PATHS;
    else process.env.AKAN_PUBLIC_BASE_PATHS = initialBasePaths;
  });

  test("hands the sign-in page the consent route without the basePath the browser sees", () => {
    process.env.AKAN_PUBLIC_BASE_PATHS = "soft,office";
    const resolved = resolve("/office/oauth/consent");
    expect(resolved.consentPath).toBe("/office/oauth/consent");
    expect(resolved.consentRoute).toBe("/oauth/consent");
  });

  test("leaves the route alone when its first segment is no configured basePath", () => {
    process.env.AKAN_PUBLIC_BASE_PATHS = "soft,office";
    expect(resolve("/oauth/consent").consentRoute).toBe("/oauth/consent");
    expect(resolve("/auth/oauth/consent").consentRoute).toBe("/auth/oauth/consent");
  });

  test("keeps the whole path for an app that declares no basePath", () => {
    delete process.env.AKAN_PUBLIC_BASE_PATHS;
    expect(resolve("/office/oauth/consent").consentRoute).toBe("/office/oauth/consent");
    expect(resolve("/oauth/consent").consentRoute).toBe("/oauth/consent");
  });
});

describe("oauthResourceResolver", () => {
  const ofHost = (resolveIssuer?: (req: Request) => string | null) =>
    oauthResourceResolver(
      resolveOAuthOptions({
        oauth: { issuer: "https://example.com", resource: "https://example.com/tools/mcp", resolveIssuer },
      } as unknown as Options),
    );

  test("names the /mcp and the sign-in of the host the app looked up", async () => {
    const resolver = ofHost((req) => (req.url.includes("acme") ? "https://acme.example.com/" : null));
    expect(await resolver?.(new Request("https://acme.example.com/mcp"))).toEqual({
      resource: "https://acme.example.com/mcp",
      authorizationServers: ["https://acme.example.com"],
    });
    expect(await resolver?.(new Request("https://unknown.example.com/mcp"))).toBeNull();
  });

  test("keeps the configured resource on the issuer's own host", async () => {
    const resolver = ofHost(() => "https://example.com");
    expect((await resolver?.(new Request("https://example.com/mcp")))?.resource).toBe("https://example.com/tools/mcp");
  });

  test("leaves a server with one host to its fixed resource", () => {
    expect(ofHost()).toBeUndefined();
  });
});

describe("issuerForOAuthResource", () => {
  const mainHost = "https://auth.example.com";
  const teamHost = "https://acme.example.com";
  const mainResource = "https://app.example.com/mcp";
  const optionOf = () =>
    resolveOAuthOptions({
      oauth: {
        issuer: mainHost,
        resource: mainResource,
        resolveIssuer: (req: Request) => (req.url.startsWith(teamHost) ? teamHost : null),
      },
    } as unknown as Options);
  const isTakenAt = async (host: string, resource: string) =>
    await isSameOAuthIssuer(optionOf(), new Request(`${host}/oauth/token`), resource);

  test("is the configured issuer for the main resource, also when that stands on another host", async () => {
    expect(issuerForOAuthResource(optionOf(), mainResource)).toBe(mainHost);
    expect(await isTakenAt(mainHost, mainResource)).toBe(true);
    expect(await isTakenAt(teamHost, mainResource)).toBe(false);
  });

  test("is the resource's own host for a team's", async () => {
    expect(issuerForOAuthResource(optionOf(), `${teamHost}/mcp`)).toBe(teamHost);
    expect(await isTakenAt(teamHost, `${teamHost}/mcp`)).toBe(true);
    expect(await isTakenAt(mainHost, `${teamHost}/mcp`)).toBe(false);
  });
});
