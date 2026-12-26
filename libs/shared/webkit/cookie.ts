import type { Me, Self } from "@libs/shared/common";
import { getEnv } from "akanjs/base";
import { getAccount, router } from "akanjs/client";
import React from "react";
import { SessionClock } from "./sessionClock";

export interface GetOption {
  unauthorize: string;
}

const refuse = ({ unauthorize }: GetOption) => {
  if (unauthorize === "notFound") router.notFound();
  else if (getEnv().side === "client") router.redirect(unauthorize);
  else React.use(router.redirect(unauthorize));
};

type Answer<Option, Identity> = Option extends GetOption ? Identity : Identity | undefined;

const answerOf = <Option extends GetOption | undefined, Identity>(identity: Identity | undefined, option?: Option) => {
  if (!identity && option) refuse(option);
  return identity as Answer<Option, Identity>;
};

export function getMe<O extends GetOption | undefined>(option?: O): O extends GetOption ? Me : Me | undefined {
  return answerOf(getAccount<{ me?: Me }>().me, option);
}

export function getSelf<O extends GetOption | undefined>(option?: O): O extends GetOption ? Self : Self | undefined {
  return answerOf(getAccount<{ self?: Self }>().self, option);
}

export function getLiveSelf<O extends GetOption | undefined>(
  option?: O,
): O extends GetOption ? Self : Self | undefined {
  const { self, exp, iat } = getAccount<{ self?: Self; exp?: number; iat?: number }>();
  return answerOf(self && (!exp || SessionClock.isLive(exp, iat)) ? self : undefined, option);
}

export const isAgentRender = () => {
  const { client_id: clientId, aud } = getAccount<{ client_id?: string; aud?: string | string[] }>();
  return !!clientId || !!aud?.length;
};
