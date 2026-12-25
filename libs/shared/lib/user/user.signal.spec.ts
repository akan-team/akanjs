import { expect } from "bun:test";
import type * as adminSpec from "@libs/shared/lib/admin/admin.signal.spec";
import { dayjs } from "akanjs/base";
import type { DocumentModel } from "akanjs/constant";
import { getOrSetupSignalTestFetch, sample, sampleOf } from "akanjs/test";

import * as cnst from "../cnst";
import type { fetch as sharedFetch } from "../useServer";

type SharedFetch = typeof sharedFetch;

//? Read by the server when the test system boots, so it is set at import. The master code only vouches for an
//? address on a reserved test domain (RFC 2606), which is why the fixtures sign up on `signup.test`.
process.env.MASTER_EMAILCODE ??= "135790";
export const testEmailCode = process.env.MASTER_EMAILCODE;
//? One per test that takes a number: the server holds the numbers of all files, and an account keeps the one it proved.
process.env.MASTER_PHONES ??= Array.from({ length: 6 }, (_, idx) => `010-0000-000${idx}`).join(",");
process.env.MASTER_PHONECODE ??= "246802";
export const testPhones = process.env.MASTER_PHONES.split(",");
export const testPhoneCode = process.env.MASTER_PHONECODE;
export const testEmail = () => `${crypto.randomUUID().slice(0, 12)}@signup.test`;

//? Set at import for the same reason. A master number takes the fixed code only in a local or testing run.
process.env.MASTER_PHONES ??= "010-0000-0000,010-0000-0001,010-0000-0002,010-0000-0003";
process.env.MASTER_PHONECODE ??= "000000";

//? Each sign-up runs on a clone of its own, which the harness gives its own address, so the per-IP limits on the
//? public sign-up endpoints count one simulated person rather than every fixture in the process.
const getFetch = async () => (await getOrSetupSignalTestFetch<SharedFetch>()).clone() as SharedFetch;

export interface UserAgent<Fetch = SharedFetch, User = cnst.User, UserInput = cnst.UserInput> {
  user: User;
  fetch: Fetch;
  accessToken: cnst.util.AccessToken;
  userInput: DocumentModel<UserInput>;
}
export type AdminAgent<Fetch = SharedFetch> = adminSpec.AdminAgent<Fetch>;

export const getUserAgentWithPhone = async <Fetch = SharedFetch, User = cnst.User, UserInput = cnst.UserInput>(
  phoneIdx = 0,
): Promise<UserAgent<Fetch, User, UserInput>> => {
  const fetch = await getFetch();
  const phone = testPhones[phoneIdx] ?? "010-0000-0000";
  const phoneCode = testPhoneCode;
  const userInput = sampleOf(cnst.UserInput);

  // 1. 중복된 폰번호가 있는지 확인
  expect(await fetch.userExistsHasPhone(phone)).toBeFalsy();

  // 2. 폰번호로 유저 생성 및 인증코드 요청
  const { userId, signupToken } = await fetch.generatePrepareUser(null);
  await fetch.setPhoneInPrepareUser(userId, phone, "dummy", signupToken);

  // 3. 인증코드 인증
  await fetch.verifyPhoneInPrepareUser(userId, phone, phoneCode, signupToken);
  //? The default sign-up policy opens a draft only on a proven address, so the phone account proves one as well.
  await fetch.setAccountIdInPrepareUser(userId, testEmail(), signupToken);
  await fetch.requestEmailCodeInPrepareUser(userId, signupToken);
  await fetch.verifyEmailInPrepareUser(userId, testEmailCode, signupToken);

  // 4. 유저 정보 업데이트
  await fetch.setAgreePoliciesOfPrepareUser(userId, ["privacy", "termsofservice"], signupToken);

  // 5. 유저 활성화
  const accessToken = await fetch.activateUser(userId, signupToken);
  const userFetch = fetch.clone({ jwt: accessToken.jwt }) as SharedFetch;

  // 6. 로그인
  const user = (await userFetch.getSelf()) as User & cnst.User;
  expect(user.status).toBe("active");
  expect(await fetch.userExistsHasPhone(phone)).toBeTruthy();

  // 7. 디바이스 토큰 추가
  const deviceToken = {
    token: "dummy",
    provider: "fcm",
    platform: "web",
    deviceId: "dummy-device",
    updatedAt: dayjs(),
  } as const;
  expect(await userFetch.addNotiDeviceTokenOfSelf(deviceToken)).toBeTruthy();

  // 8. 유저 정보 확인
  expect(user).toMatchObject({ id: user.id, status: "active", roles: ["user"], profileStatus: "prepare" });

  return {
    user: user as User,
    fetch: userFetch as Fetch,
    accessToken,
    userInput: userInput as unknown as DocumentModel<UserInput>,
  };
};

export const getUserAgentWithPassword = async <
  Fetch = SharedFetch,
  User = cnst.User,
  UserInput = cnst.UserInput,
>(): Promise<UserAgent<Fetch, User, UserInput>> => {
  const fetch = await getFetch();
  const accountId = testEmail();
  const password = sample.string({ length: 10 });
  const userInput = sampleOf(cnst.UserInput);

  // 1. 중복된 아이디가 있는지 확인
  expect(await fetch.userExistsHasAccountId(accountId)).toBeFalsy();

  // 2. 유저 생성 및 아이디 설정
  const { userId, signupToken } = await fetch.generatePrepareUser(null);
  await fetch.setAccountIdInPrepareUser(userId, accountId, signupToken);
  await fetch.requestEmailCodeInPrepareUser(userId, signupToken);
  await fetch.verifyEmailInPrepareUser(userId, testEmailCode, signupToken);

  // 3. 비밀번호 설정
  await fetch.setPasswordInPrepareUser(userId, accountId, password, signupToken);

  // 4. 유저 정보 업데이트
  await fetch.setAgreePoliciesOfPrepareUser(userId, ["privacy", "termsofservice"], signupToken);

  // 5. 유저 활성화
  const accessToken = await fetch.activateUser(userId, signupToken);
  const userFetch = fetch.clone({ jwt: accessToken.jwt }) as SharedFetch;

  // 6. 로그인
  const user = (await userFetch.getSelf()) as User & cnst.User;
  expect(user.status).toBe("active");
  expect(await fetch.userExistsHasAccountId(accountId)).toBeTruthy();

  // 7. 유저 정보 확인
  expect(user).toMatchObject({ id: user.id, status: "active", roles: ["user"], profileStatus: "prepare" });

  return {
    user: user as User,
    fetch: userFetch as Fetch,
    accessToken,
    userInput: userInput as unknown as DocumentModel<UserInput>,
  };
};
