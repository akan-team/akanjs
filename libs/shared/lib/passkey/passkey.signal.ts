import {
  Account,
  Admin,
  makeAccessTokenResponse,
  OwnPasskey,
  OwnPasskeyOrAdmin,
  Person,
  Self,
  User,
} from "@libs/shared/srvkit";
import { Any, ID } from "akanjs/base";
import { endpoint, internal, Ip, Public, Req, slice } from "akanjs/signal";

import * as cnst from "../cnst";
import * as srv from "../srv";

export class PasskeyInternal extends internal(srv.passkey, () => ({})) {}

export class PasskeySlice extends slice(
  srv.passkey,
  {
    guards: {
      root: Admin,
      get: OwnPasskeyOrAdmin,
      cru: OwnPasskey,
      create: false,
      update: [OwnPasskey, Person],
      remove: [Admin, Person],
    },
    mcp: false,
  },
  (init) => ({
    inSelf: init({ guards: [User, Person], mcp: false })
      .with(Self)
      .exec(function (self) {
        return this.passkeyService.queryOfUser(self.id);
      }),
    inUser: init({ guards: [Admin, Person], mcp: false })
      .param("userId", ID)
      .exec(function (userId) {
        return this.passkeyService.queryOfUser(userId);
      }),
  }),
) {}

export class PasskeyEndpoint extends endpoint(srv.passkey, ({ query, mutation }) => ({
  // A query, since it writes no record: the challenge it hands out waits in the cache until it is answered or runs out.
  getPasskeyPrompt: query(cnst.PasskeyPrompt, {
    guards: [User, Person],
    mcp: false,
    rateLimit: { calls: 20, by: "account" },
  })
    .with(Self)
    .with(Account)
    .exec(async function (self, account) {
      return await this.passkeyService.startAdding(self.id, account);
    }),
  startPasskey: mutation(cnst.PasskeyPrompt, {
    guards: [User, Person],
    mcp: false,
    rateLimit: { calls: 20, by: "account" },
  })
    .body("password", String)
    .with(Self)
    .with(Account)
    .with(Ip, { nullable: true })
    .exec(async function (password, self, account, ip) {
      return await this.passkeyService.startAdding(self.id, account, password, ip);
    }),
  addPasskey: mutation(cnst.Passkey, {
    guards: [User, Person],
    mcp: false,
    rateLimit: { calls: 20, by: "account" },
  })
    .body("ticket", String)
    .body("answer", Any)
    .with(Self)
    .with(Account)
    .exec(async function (ticket, answer, self, account) {
      return await this.passkeyService.add(self.id, account, ticket, answer);
    }),
  removePasskeyOfSelf: mutation(cnst.PasskeyPrompt, {
    guards: [OwnPasskey, Person],
    mcp: false,
    rateLimit: { calls: 20, by: "account" },
  })
    .param("passkeyId", ID)
    .body("password", String, { nullable: true })
    .with(Self)
    .with(Account)
    .with(Ip, { nullable: true })
    .exec(async function (passkeyId, password, self, account, ip) {
      return await this.passkeyService.removeOwn(self.id, account, passkeyId, password, ip);
    }),
  startPasskeySignin: mutation(cnst.PasskeyPrompt, {
    guards: [Public],
    nullable: true,
    mcp: false,
    rateLimit: { calls: 120 },
  }).exec(async function () {
    return await this.passkeyService.startSignin();
  }),
  signinWithPasskey: mutation(cnst.util.AccessToken, { guards: [Public], mcp: false, rateLimit: { calls: 20 } })
    .body("ticket", String)
    .body("answer", Any)
    .with(Account)
    .with(Req)
    .exec(async function (ticket, answer, account, req) {
      return makeAccessTokenResponse(await this.passkeyService.signin(ticket, answer, account), { req }) as never;
    }),
})) {}
