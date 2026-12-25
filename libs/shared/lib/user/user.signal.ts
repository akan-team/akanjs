import {
  Account,
  Admin,
  browserRefreshGraceMs,
  heldRefreshTokens,
  makeAccessTokenResponse,
  makeSignoutResponse,
  makeSignupTicketResponse,
  makeSsoSigninResponse,
  OwnImages,
  Person,
  readRefreshTokenCookie,
  Self,
  SelfOrAdmin,
  SelfOrStaff,
  type SerAccount,
  SignupHolder,
  SignupToken,
  SSO,
  SsoFlow,
  Staff,
  User,
} from "@libs/shared/srvkit";
import { Any, ID } from "akanjs/base";
import { endpoint, internal, Ip, Public, Req, slice } from "akanjs/signal";

import * as cnst from "../cnst";
import { Err } from "../dict";
import * as srv from "../srv";

export class UserInternal extends internal(srv.user.with(srv.passkey), ({ cron }) => ({
  // Every mode, unlike the summary cron: an expired restriction has to end wherever the app runs.
  releaseExpiredRestrictions: cron("*/10 * * * *", { serverMode: "batch" }).exec(async function () {
    await this.userService.releaseExpiredRestrictions();
  }),
  purgeEndedSignups: cron("20 * * * *", { serverMode: "batch" }).exec(async function () {
    await this.userService.purgeEndedSignups();
  }),
  purgeDepartures: cron("35 * * * *", { serverMode: "batch" }).exec(async function () {
    await this.userService.purgeDepartures({
      purgePasskeys: async (userId) => await this.passkeyService.purgeOfUser(userId),
    });
  }),
})) {}

export class UserSlice extends slice(
  srv.user,
  {
    guards: {
      root: Staff,
      get: Public,
      cru: SelfOrAdmin,
      create: Admin,
      update: [SelfOrAdmin, OwnImages],
      remove: [SelfOrAdmin, Person],
    },
  },
  () => ({}),
) {}

export class UserEndpoint extends endpoint(srv.user.with(srv.util.security, srv.sign), ({ query, mutation }) => ({
  // The unread badge the app shell draws. It counts what the person has looked at, so an agent moving it
  // rewrites the record of what they read.
  addBadgeCount: mutation(cnst.User, { guards: [SelfOrAdmin], mcp: false })
    .param("userId", ID)
    .exec(async function (userId) {
      return await this.userService.addBadgeCount(userId);
    }),
  subBadgeCount: mutation(cnst.User, { guards: [SelfOrAdmin], mcp: false })
    .param("userId", ID)
    .exec(async function (userId) {
      return await this.userService.subBadgeCount(userId);
    }),
  getUserIdHasNickname: query(ID, { guards: [Public], nullable: true, mcp: false, rateLimit: { calls: 120 } })
    .param("nickname", String)
    .exec(async function (nickname) {
      return await this.userService.getUserIdHasNickname(nickname);
    }),
  getSelf: query(cnst.User, { guards: [Public], nullable: true, mcp: false })
    .with(Self, { nullable: true })
    .exec(async function (self) {
      if (!self) return null;
      return await this.userService.getUser(self.id);
    }),
  signinWithSignToken: mutation(cnst.util.AccessToken, { guards: [Public], mcp: false, rateLimit: { calls: 20 } })
    .body("signToken", String)
    .with(Account)
    .with(Req)
    .exec(async function (signToken, account, req) {
      return makeAccessTokenResponse(await this.signService.signinWithSignToken(signToken, account), { req }) as never;
    }),
  signoutUser: mutation(cnst.util.AccessToken, { guards: [Public], mcp: false, rateLimit: { calls: 60 } })
    .body("pushDeviceId", String, { nullable: true })
    .body("refreshToken", String, { nullable: true })
    .body("adminRefreshToken", String, { nullable: true })
    .with(Account)
    .with(Req)
    .exec(async function (pushDeviceId, refreshToken, adminRefreshToken, account, request) {
      const held = heldRefreshTokens(request, refreshToken, adminRefreshToken);
      return makeSignoutResponse(await this.userService.signoutBoth(account, held, pushDeviceId)) as never;
    }),
  activateUser: mutation(cnst.util.AccessToken, { guards: [SignupHolder], mcp: false })
    .param("userId", ID)
    .body("signupToken", String)
    .with(Account)
    .with(Req)
    .exec(async function (userId, _signupToken, account, req) {
      return makeAccessTokenResponse(await this.userService.activateUser(userId, account), {
        endsSignup: true,
        req,
      }) as never;
    }),
  activateUserWithAgreePolicies: mutation(cnst.util.AccessToken, { guards: [SignupHolder], mcp: false })
    .param("userId", ID)
    .body("agreePolicies", [String])
    .body("signupToken", String)
    .with(Account)
    .with(Req)
    .exec(async function (userId, agreePolicies, _signupToken, account, req) {
      return makeAccessTokenResponse(await this.userService.activateUser(userId, account, agreePolicies), {
        endsSignup: true,
        req,
      }) as never;
    }),
  // An admin vouches for the account, so the signup policy does not apply and no session is handed out.
  activateUserByAdmin: mutation(cnst.User, { guards: [Admin], mcp: false })
    .param("userId", ID)
    .exec(async function (userId) {
      return await this.userService.activateUserByAdmin(userId);
    }),
  // Resumes the draft its token names, or opens a new one; either way the answer carries a fresh token.
  generatePrepareUser: mutation(cnst.SignupTicket, { guards: [Public], mcp: false, rateLimit: { calls: 60 } })
    .body("signupToken", String, { nullable: true })
    .with(Req)
    .exec(async function (signupToken, req) {
      return makeSignupTicketResponse(
        await this.userService.openSignup(signupToken || SignupToken.cookieOf(req)),
      ) as never;
    }),
  setNicknameOfSelf: mutation(cnst.User, { guards: [User] })
    .body("nickname", String)
    .with(Self)
    .exec(async function (nickname, self) {
      return await this.userService.setNickname(self.id, nickname);
    }),
  // Kept for app builds released before leaveSelf, which save the survey here and then call removeUser; on its own it
  // records a reason for a departure that has not happened.
  setLeaveInfoOfSelf: mutation(cnst.User, { guards: [User], mcp: false })
    .body("leaveInfo", cnst.LeaveInfo)
    .with(Self)
    .exec(async function (leaveInfo, self) {
      return await this.userService.setLeaveInfo(self.id, leaveInfo);
    }),
  //? A leave preparer may reach outside the database, which runs past the client's default 30s.
  leaveSelf: mutation(cnst.User, { guards: [User, Person], timeout: 10 * 60_000 })
    .body("leaveInfo", cnst.LeaveInfo, { nullable: true })
    .with(Self)
    .exec(async function (leaveInfo, self) {
      return await this.userService.leave(self.id, leaveInfo);
    }),
  leaveAndSignoutSelf: mutation(cnst.util.AccessToken, { guards: [User, Person], mcp: false, timeout: 10 * 60_000 })
    .body("leaveInfo", cnst.LeaveInfo, { nullable: true })
    .body("pushDeviceId", String, { nullable: true })
    .body("adminRefreshToken", String, { nullable: true })
    .with(Self)
    .with(Account)
    .with(Req)
    .exec(async function (leaveInfo, pushDeviceId, adminRefreshToken, self, account, request) {
      const signedOut = await this.userService.leaveAndSignout(self.id, leaveInfo, pushDeviceId);
      const { admin } = heldRefreshTokens(request, null, adminRefreshToken);
      await this.userService.signoutAdminBeside(account, admin);
      return makeSignoutResponse(signedOut) as never;
    }),
  myAccountId: query(String, { guards: [User], nullable: true })
    .with(Self)
    .exec(async function (self) {
      return await this.userService.getAccountId(self.id, false);
    }),

  userExistsHasAccountId: query(Boolean, { guards: [Public], mcp: false, rateLimit: { calls: 20 } })
    .param("accountId", String)
    .exec(async function (accountId) {
      return await this.userService.isAccountIdTaken(accountId);
    }),
  setAccountIdInPrepareUser: mutation(Boolean, {
    guards: [SignupHolder],
    mcp: false,
    rateLimit: { calls: 60 },
    errors: { 400: ["user.error.signupAccountIdNotEmail"] },
  })
    .body("userId", ID)
    .body("accountId", String)
    .body("signupToken", String)
    .exec(async function (userId, accountId) {
      await this.signService.setAccountIdInPrepareUser(userId, accountId);
      return true;
    }),
  setPasswordInPrepareUser: mutation(Boolean, { guards: [SignupHolder], mcp: false, rateLimit: { calls: 60 } })
    .body("userId", ID)
    .body("accountId", String, { nullable: true })
    .body("password", String)
    .body("signupToken", String)
    .exec(async function (userId, accountId, password) {
      await this.signService.setPasswordInPrepareUser(userId, accountId, password);
      return true;
    }),
  signinWithPassword: mutation(cnst.util.AccessToken, { guards: [Public], mcp: false, rateLimit: { calls: 60 } })
    .body("accountId", String)
    .body("password", String)
    .with(Account)
    .with(Ip, { nullable: true })
    .with(Req)
    .exec(async function (accountId, password, account, ip, req) {
      return makeAccessTokenResponse(await this.signService.signinWithPassword(accountId, password, account, ip), {
        req,
      }) as never;
    }),
  changePassword: mutation(Boolean, { guards: [User, Person], rateLimit: { calls: 10, by: "account" } })
    .body("password", String)
    .body("prevPassword", String)
    .with(Self)
    .with(Account)
    .exec(async function (password, prevPassword, self, account) {
      const keptSessionIds = await this.userService.sessionIdsHereOf(account);
      await this.signService.changePassword(self.id, password, prevPassword, keptSessionIds);
      return true;
    }),
  requestPhoneCodeForSetPassword: mutation(Boolean, {
    guards: [User],
    mcp: false,
    rateLimit: { calls: 5, by: "account" },
  })
    .body("phone", String)
    .body("hash", String)
    .with(Self)
    .exec(async function (phone, hash, self) {
      await this.signService.requestPhoneCodeForSetPassword(self.id, phone, hash);
      return true;
    }),
  getSignTokenForSetPassword: mutation(String, { guards: [User], mcp: false })
    .body("phone", String)
    .body("phoneCode", String)
    .with(Self)
    .exec(async function (phone, phoneCode, self) {
      return await this.signService.getSignTokenForSetPassword(self.id, phone, phoneCode);
    }),
  setPasswordWithSignToken: mutation(Boolean, { guards: [User, Person], mcp: false })
    .body("password", String)
    .body("signToken", String)
    .with(Self)
    .with(Account)
    .exec(async function (password, signToken, self, account) {
      const keptSessionIds = await this.userService.sessionIdsHereOf(account);
      await this.signService.setPasswordWithSignToken(self.id, password, signToken, keptSessionIds);
      return true;
    }),
  resetPassword: mutation(Boolean, { guards: [Public], mcp: false, rateLimit: { calls: 20 } })
    .body("accountId", String)
    .exec(async function (accountId) {
      return await this.signService.resetPassword(accountId);
    }),
  requestEmailCodeInPrepareUser: mutation(Boolean, { guards: [SignupHolder], mcp: false, rateLimit: { calls: 60 } })
    .body("userId", ID)
    .body("signupToken", String)
    .exec(async function (userId) {
      await this.signService.requestEmailCodeInPrepareUser(userId);
      return true;
    }),
  verifyEmailInPrepareUser: mutation(String, { guards: [SignupHolder], mcp: false, rateLimit: { calls: 60 } })
    .body("userId", ID)
    .body("emailCode", String)
    .body("signupToken", String)
    .with(Ip, { nullable: true })
    .exec(async function (userId, emailCode, _signupToken, ip) {
      return await this.signService.verifyEmailInPrepareUser(userId, emailCode, ip);
    }),
  setPasswordInPrepareUserWithSignToken: mutation(Boolean, {
    guards: [SignupHolder],
    mcp: false,
    rateLimit: { calls: 60 },
  })
    .body("userId", ID)
    .body("password", String)
    .body("signToken", String)
    .body("signupToken", String)
    .exec(async function (userId, password, signToken) {
      await this.signService.setPasswordInPrepareUserWithSignToken(userId, password, signToken);
      return true;
    }),

  requestEmailCodeInActiveUser: mutation(Boolean, {
    guards: [User, Person],
    mcp: false,
    rateLimit: { calls: 5, windowMs: 3_600_000, by: "account" },
  })
    .body("email", String)
    .with(Self)
    .exec(async function (email, self) {
      await this.signService.requestEmailCodeInActiveUser(self.id, email);
      return true;
    }),
  verifyEmailInActiveUser: mutation(Boolean, {
    guards: [User, Person],
    mcp: false,
    rateLimit: { calls: 20, windowMs: 3_600_000, by: "account" },
  })
    .body("email", String)
    .body("emailCode", String)
    .with(Self)
    .exec(async function (email, emailCode, self) {
      await this.signService.verifyEmailInActiveUser(self.id, email, emailCode);
      return true;
    }),
  verifiedEmailsOfSelf: query([cnst.VerifiedEmail], { guards: [User, Person], mcp: false })
    .with(Self)
    .exec(async function (self) {
      return await this.userService.listVerifiedEmailEntries(self.id);
    }),
  removeVerifiedEmailOfSelf: mutation(Boolean, { guards: [User, Person], mcp: false })
    .body("email", String)
    .with(Self)
    .exec(async function (email, self) {
      await this.userService.removeVerifiedEmail(self.id, email);
      return true;
    }),
  userExistsHasPhone: query(Boolean, { guards: [Public], mcp: false, rateLimit: { calls: 20 } })
    .param("phone", String)
    .exec(async function (phone) {
      return await this.signService.userExistsHasPhone(phone);
    }),
  setPhoneInPrepareUser: mutation(Boolean, { guards: [SignupHolder], mcp: false, rateLimit: { calls: 60 } })
    .body("userId", ID)
    .body("phone", String)
    .body("hash", String)
    .body("signupToken", String)
    .exec(async function (userId, phone, hash) {
      await this.signService.setPhoneInPrepareUser(userId, phone, hash);
      return true;
    }),
  verifyPhoneInPrepareUser: mutation(Boolean, { guards: [SignupHolder], mcp: false, rateLimit: { calls: 60 } })
    .body("userId", ID)
    .body("phone", String, { nullable: true })
    .body("phoneCode", String)
    .body("signupToken", String)
    .with(Ip, { nullable: true })
    .exec(async function (userId, phone, phoneCode, _signupToken, ip) {
      await this.signService.verifyPhoneInPrepareUser(userId, phone, phoneCode, ip);
      return true;
    }),
  requestPhoneCodeForChangePhone: mutation(Boolean, {
    guards: [User],
    mcp: false,
    rateLimit: { calls: 5, by: "account" },
  })
    .body("phone", String)
    .body("hash", String)
    .with(Self)
    .exec(async function (phone, hash, self) {
      await this.signService.requestPhoneCodeForChangePhone(self.id, phone, hash);
      return true;
    }),
  setPhoneInActiveUser: mutation(Boolean, { guards: [User], mcp: false })
    .body("phone", String)
    .body("phoneCode", String)
    .with(Self)
    .exec(async function (phone, phoneCode, self) {
      await this.signService.setPhoneInActiveUser(self.id, phone, phoneCode);
      return true;
    }),
  requestPhoneCodeForSignin: mutation(Boolean, { guards: [Public], mcp: false, rateLimit: { calls: 20 } })
    .body("phone", String)
    .body("hash", String)
    .exec(async function (phone, hash) {
      await this.signService.requestPhoneCodeForSignin(phone, hash);
      return true;
    }),
  getSignTokenForSignin: mutation(String, { guards: [Public], mcp: false, rateLimit: { calls: 20 } })
    .body("phone", String)
    .body("phoneCode", String)
    .with(Ip, { nullable: true })
    .exec(async function (phone, phoneCode, ip) {
      return await this.signService.getSignTokenForSignin(phone, phoneCode, ip);
    }),

  requestEmailCodeForResetPassword: mutation(Boolean, { guards: [Public], mcp: false, rateLimit: { calls: 20 } })
    .body("accountId", String)
    .exec(async function (accountId) {
      await this.signService.requestEmailCodeForResetPassword(accountId);
      return true;
    }),
  verifyEmailCodeForResetPassword: mutation(String, { guards: [Public], mcp: false, rateLimit: { calls: 20 } })
    .body("accountId", String)
    .body("emailCode", String)
    .with(Ip, { nullable: true })
    .exec(async function (accountId, emailCode, ip) {
      return await this.signService.verifyEmailCodeForResetPassword(accountId, emailCode, ip);
    }),
  resetPasswordWithSignToken: mutation(Boolean, { guards: [Public], mcp: false, rateLimit: { calls: 20 } })
    .body("accountId", String)
    .body("password", String)
    .body("signToken", String)
    .exec(async function (accountId, password, signToken) {
      await this.signService.resetPasswordWithSignToken(accountId, password, signToken);
      return true;
    }),

  addUserRole: mutation(cnst.User, { guards: [Admin], mcp: false })
    .param("userId", ID)
    .body("role", cnst.UserRole)
    .exec(async function (userId, role) {
      return await this.userService.addUserRole(userId, role);
    }),
  subUserRole: mutation(cnst.User, { guards: [Admin], mcp: false })
    .param("userId", ID)
    .body("role", cnst.UserRole)
    .exec(async function (userId, role) {
      return await this.userService.subUserRole(userId, role);
    }),
  // Restricting and releasing an account is a moderation decision with a person behind it.
  restrictUser: mutation(cnst.User, { guards: [Admin], mcp: false })
    .param("userId", ID)
    .body("reason", String)
    .body("until", Date, { nullable: true })
    .exec(async function (userId, reason, until) {
      return await this.userService.restrictUser(userId, reason, until);
    }),
  releaseUser: mutation(cnst.User, { guards: [Admin], mcp: false })
    .param("userId", ID)
    .exec(async function (userId) {
      return await this.userService.releaseUser(userId);
    }),
  getRestrictInfo: query(cnst.RestrictInfo, { guards: [SelfOrStaff], nullable: true })
    .param("userId", ID)
    .exec(async function (userId) {
      return await this.userService.getRestrictInfo(userId);
    }),
  // The next three change somebody else's credentials, so from an agent's token, the operator's own included, they are
  // account takeover; `Person` refuses one on every transport, which `mcp: false` alone does not.
  setAccountIdByAdmin: mutation(Boolean, { guards: [Admin, Person], mcp: false })
    .param("userId", ID)
    .body("accountId", String)
    .body("toAnotherPerson", Boolean, { nullable: true })
    .exec(async function (userId, accountId, toAnotherPerson) {
      await this.signService.setAccountIdByAdmin(userId, accountId, !!toAnotherPerson);
      return true;
    }),
  setPasswordByAdmin: mutation(Boolean, { guards: [Admin, Person], mcp: false })
    .param("userId", ID)
    .body("password", String)
    .exec(async function (userId, password) {
      await this.signService.setPasswordByAdmin(userId, password);
      return true;
    }),
  setPhoneByAdmin: mutation(Boolean, { guards: [Admin, Person], mcp: false })
    .param("userId", ID)
    .body("phone", String)
    .body("toAnotherPerson", Boolean, { nullable: true })
    .exec(async function (userId, phone, toAnotherPerson) {
      await this.signService.setPhoneByAdmin(userId, phone, !!toAnotherPerson);
      return true;
    }),
  // Mints a token for someone else, so on an agent shelf it is a way around every other guard in the catalogue:
  // one call and the rest of the session acts as that account. Impersonation stays an operator's own action.
  getAccessTokenByAdmin: query(cnst.util.AccessToken, { guards: [Admin, Person], mcp: false })
    .param("userId", ID)
    .exec(async function (userId) {
      return await this.userService.getAccessTokenByAdmin(userId);
    }),
  getEncourageInfo: query(cnst.EncourageInfo, { guards: [Staff] })
    .param("userId", ID)
    .exec(async function (userId) {
      return await this.userService.getEncourageInfo(userId);
    }),
  setJourneyByAdmin: mutation(Boolean, { guards: [Admin] })
    .param("userId", ID)
    .body("journey", cnst.Journey)
    .exec(async function (userId, journey) {
      await this.userService.setJourney(userId, journey);
      return true;
    }),
  setInquiryByAdmin: mutation(Boolean, { guards: [Admin] })
    .param("userId", ID)
    .body("inquiry", cnst.Inquiry)
    .exec(async function (userId, inquiry) {
      await this.userService.setInquiry(userId, inquiry);
      return true;
    }),

  setNicknameOfPrepareUser: mutation(Boolean, { guards: [SignupHolder], mcp: false, rateLimit: { calls: 120 } })
    .body("userId", ID)
    .body("nickname", String)
    .body("signupToken", String)
    .exec(async function (userId, nickname) {
      await this.userService.setNicknameOfPrepareUser(userId, nickname);
      return true;
    }),
  setNameOfPrepareUser: mutation(Boolean, { guards: [SignupHolder], mcp: false })
    .body("userId", ID)
    .body("name", String)
    .body("signupToken", String)
    .exec(async function (userId, name) {
      await this.userService.setNameOfPrepareUser(userId, name);
      return true;
    }),
  setAgreePoliciesOfPrepareUser: mutation(Boolean, { guards: [SignupHolder], mcp: false })
    .body("userId", ID)
    .body("agreePolicies", [String])
    .body("signupToken", String)
    .exec(async function (userId, agreePolicies) {
      await this.userService.setAgreePoliciesOfPrepareUser(userId, agreePolicies);
      return true;
    }),
  setNotiSettingOfUser: mutation(Boolean, { guards: [SelfOrAdmin] })
    .body("userId", ID)
    .body("notiSetting", cnst.NotiSetting)
    .exec(async function (userId, notiSetting) {
      return await this.userService.setNotiSettingOfUser(userId, notiSetting);
    }),
  // A device's push token, registered by the running client. There is no device on the other end of an MCP call.
  addNotiDeviceTokenOfSelf: mutation(Boolean, { guards: [User], mcp: false })
    .body("deviceToken", cnst.DeviceToken)
    .with(Self)
    .with(Account)
    .exec(async function (deviceToken, self, account) {
      return await this.userService.addNotiDeviceTokenOfUser(self.id, deviceToken, account);
    }),
  subNotiDeviceTokenOfSelf: mutation(Boolean, { guards: [User], mcp: false })
    .body("notiDeviceToken", String)
    .with(Self)
    .exec(async function (notiDeviceToken, self) {
      return await this.userService.subNotiDeviceTokenOfUser(self.id, notiDeviceToken);
    }),
  // `notiInfo` is a secret field, so the settings screen cannot read its own state off `self`. These two answer
  // the single question it has instead of handing back every device the account has ever registered.
  hasNotiDeviceTokenOfSelf: query(Boolean, { guards: [User], mcp: false })
    .search("notiDeviceToken", String)
    .with(Self)
    .exec(async function (notiDeviceToken, self) {
      if (!notiDeviceToken) return false;
      return await this.userService.hasNotiDeviceTokenOfUser(self.id, notiDeviceToken);
    }),
  notiSettingOfSelf: query(cnst.NotiSetting, { guards: [User], mcp: false })
    .with(Self)
    .exec(async function (self) {
      return await this.userService.getNotiSettingOfUser(self.id);
    }),

  github: query(Any, { guards: [SSO.Github] })
    .with(Req)
    .exec(async function (req) {
      return await SsoFlow.start("github", req as Bun.BunRequest, this.signService);
    }),
  githubCallback: query(Any, { guards: [SSO.Github], path: "github/callback" })
    .with(Req)
    .exec(async function (req) {
      return await SsoFlow.callback("github", req as Bun.BunRequest & { account?: SerAccount }, this.signService);
    }),
  google: query(Any, { guards: [SSO.Google] })
    .with(Req)
    .exec(async function (req) {
      return await SsoFlow.start("google", req as Bun.BunRequest, this.signService);
    }),
  googleCallback: query(Any, { guards: [SSO.Google], path: "google/callback" })
    .with(Req)
    .exec(async function (req) {
      return await SsoFlow.callback("google", req as Bun.BunRequest & { account?: SerAccount }, this.signService);
    }),
  facebook: query(Any, { guards: [SSO.Facebook] })
    .with(Req)
    .exec(async function (req) {
      return await SsoFlow.start("facebook", req as Bun.BunRequest, this.signService);
    }),
  facebookCallback: query(Any, { guards: [SSO.Facebook], path: "facebook/callback" })
    .with(Req)
    .exec(async function (req) {
      return await SsoFlow.callback("facebook", req as Bun.BunRequest & { account?: SerAccount }, this.signService);
    }),
  apple: query(Any, { guards: [SSO.Apple] })
    .with(Req)
    .exec(async function (req) {
      return await SsoFlow.start("apple", req as Bun.BunRequest, this.signService);
    }),
  appleCallback: query(Any, { guards: [SSO.Apple], path: "apple/callback" })
    .with(Req)
    .exec(async function (req) {
      return await SsoFlow.callback("apple", req as Bun.BunRequest & { account?: SerAccount }, this.signService);
    }),
  kakao: query(Any, { guards: [SSO.Kakao] })
    .with(Req)
    .exec(async function (req) {
      return await SsoFlow.start("kakao", req as Bun.BunRequest, this.signService);
    }),
  kakaoCallback: query(Any, { guards: [SSO.Kakao], path: "kakao/callback" })
    .with(Req)
    .exec(async function (req) {
      return await SsoFlow.callback("kakao", req as Bun.BunRequest & { account?: SerAccount }, this.signService);
    }),
  naver: query(Any, { guards: [SSO.Naver] })
    .with(Req)
    .exec(async function (req) {
      return await SsoFlow.start("naver", req as Bun.BunRequest, this.signService);
    }),
  naverCallback: query(Any, { guards: [SSO.Naver], path: "naver/callback" })
    .with(Req)
    .exec(async function (req) {
      return await SsoFlow.callback("naver", req as Bun.BunRequest & { account?: SerAccount }, this.signService);
    }),
  exchangeSsoCode: mutation(cnst.SsoSignin, { guards: [Public], mcp: false, rateLimit: { calls: 20 } })
    .body("code", String)
    .body("codeVerifier", String)
    .with(Account)
    .with(Req)
    .exec(async function (code, codeVerifier, account, req) {
      const signin = await this.signService.exchangeNativeSsoCode(code, codeVerifier, account);
      return makeSsoSigninResponse(signin, req) as never;
    }),
  refreshJwt: mutation(cnst.util.AccessToken, { guards: [Public], mcp: false, rateLimit: { calls: 60 } })
    .body("refreshToken", String, { nullable: true })
    .body("attemptId", String, { nullable: true })
    .with(Account)
    .with(Req)
    .exec(async function (refreshToken, attemptId, account, request) {
      const token = refreshToken ?? readRefreshTokenCookie(request, "user");
      if (!token) throw new Err("user.error.noRefreshToken");
      return makeAccessTokenResponse(
        await this.userService.refreshUserToken(token, account, {
          graceMs: browserRefreshGraceMs,
          attemptId: attemptId ?? undefined,
        }),
        { req: request },
      ) as never;
    }),
})) {}
