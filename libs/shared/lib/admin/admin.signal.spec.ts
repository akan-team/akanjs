import { expect } from "bun:test";
import { configureSignalTest, getOrSetupSignalTestFetch, sampleOf } from "akanjs/test";

import * as cnst from "../cnst";
import type * as db from "../db";
import type * as option from "../option";
import type { fetch as sharedFetch } from "../useServer";

type SharedFetch = typeof sharedFetch;

const rootAdminInfo: option.AccountInfo = {
  accountId: `${crypto.randomUUID()}@root.test`,
  password: crypto.randomUUID(),
};
//? A lib's testing env is also every app's default env, so the tracked one names no root admin: a suite that
//? imports these fixtures boots its test server with this one.
configureSignalTest({ env: { rootAdminInfo } satisfies option.ModulesOptions });

//? A clone has an address of its own in the harness, so the per-IP limit on sign-in counts one admin, not the file's.
const getFetch = async () => (await getOrSetupSignalTestFetch<SharedFetch>()).clone() as SharedFetch;

export interface AdminAgent<Fetch = SharedFetch> {
  admin: cnst.Admin;
  fetch: Fetch;
  accessToken: cnst.util.AccessToken;
  adminInput: db.AdminInput;
  password: string;
}

export const getAdminAgentWithInitialize = async <Fetch = SharedFetch>(): Promise<AdminAgent<Fetch>> => {
  const fetch = await getFetch();
  // 1. Admin system 초기화 체크
  expect(await fetch.isAdminSystemInitialized()).toBeFalsy();

  // 2. 초기 Admin 생성
  const adminInput = sampleOf(cnst.AdminInput);
  const password = "password";
  await expect(fetch.createAdminWithInitialize(adminInput)).rejects.toThrow();
  const rootAccessToken = await fetch.signinAdmin(rootAdminInfo.accountId, rootAdminInfo.password);
  const rootFetch = fetch.clone({ jwt: rootAccessToken.jwt }) as SharedFetch;
  let admin = await rootFetch.createAdminWithInitialize(adminInput);
  expect(admin.accountId).toEqual(adminInput.accountId);
  expect(admin.password).toBeFalsy();
  await rootFetch.setAdminPassword(admin.id, password);
  expect(await fetch.isAdminSystemInitialized()).toBeTruthy();
  // 3. Admin 로그인
  const accessToken = await fetch.signinAdmin(adminInput.accountId, password);
  expect(accessToken.jwt).toBeDefined();
  const adminFetch = fetch.clone({ jwt: accessToken.jwt }) as SharedFetch;

  // 4. Admin 정보 요청
  const me = await adminFetch.me();
  if (!me) throw new Error("the signed-in admin could not read itself");
  admin = me;
  expect(admin.accountId).toEqual(adminInput.accountId);

  return { admin, fetch: adminFetch as Fetch, accessToken, adminInput, password };
};

/**
 * An admin with no role granted, which is what a `SuperAdmin` guard has to refuse.
 *
 * `getAdminAgentFromSuperAdmin` grants both `admin` and `superAdmin`, so it cannot answer whether a guard fires.
 */
export const getPlainAdminAgent = async <Fetch = SharedFetch>(agent: AdminAgent): Promise<AdminAgent<Fetch>> => {
  const fetch = await getFetch();
  const adminInput = sampleOf(cnst.AdminInput);
  const password = "password";
  const admin = await agent.fetch.createAdmin(adminInput);
  await agent.fetch.setAdminPassword(admin.id, password);
  const accessToken = await fetch.signinAdmin(adminInput.accountId, password);
  const adminFetch = fetch.clone({ jwt: accessToken.jwt }) as SharedFetch;
  return { admin, fetch: adminFetch as Fetch, accessToken, adminInput, password };
};

export const getAdminAgentFromSuperAdmin = async <Fetch = SharedFetch>(
  agent: AdminAgent,
): Promise<AdminAgent<Fetch>> => {
  const fetch = await getFetch();
  // 1. Admin 생성
  const adminInput = sampleOf(cnst.AdminInput);
  const password = "password";
  let admin = await agent.fetch.createAdmin(adminInput);
  expect(admin).toMatchObject({ accountId: adminInput.accountId });
  await agent.fetch.setAdminPassword(admin.id, password);

  // 2. Admin 권한 부여
  admin = await agent.fetch.addAdminRole(admin.id, "admin");
  expect(admin.roles).toContain("admin");
  admin = await agent.fetch.addAdminRole(admin.id, "superAdmin");
  expect(admin.roles).toContain("superAdmin");

  // 3. Admin 로그인
  const accessToken = await fetch.signinAdmin(adminInput.accountId, password);
  expect(accessToken.jwt).toBeDefined();
  const adminFetch = fetch.clone({ jwt: accessToken.jwt }) as SharedFetch;

  // 4. Admin 정보 요청
  const me = await adminFetch.me();
  if (!me) throw new Error("the signed-in admin could not read itself");
  admin = me;
  expect(admin.accountId).toEqual(adminInput.accountId);

  return { admin, fetch: adminFetch as Fetch, accessToken, adminInput, password };
};
