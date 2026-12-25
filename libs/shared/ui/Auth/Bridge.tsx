"use client";
import { cnst, st } from "@libs/shared/client";
import { ConstantRegistry } from "akanjs/constant";
import { useFetch } from "akanjs/webkit";
import { useEffect } from "react";

import { AccountSeat } from "./accountSeat";

interface BridgeProps {
  mePromise?: Promise<{ id: string } | null | undefined>;
  selfPromise?: Promise<{ id: string } | null | undefined>;
  meId?: string | null;
  selfId?: string | null;
}

export const Bridge = ({ mePromise, selfPromise, meId, selfId }: BridgeProps) => {
  const { fulfilled: meFullfilled, value: me } = useFetch(mePromise);
  const { fulfilled: selfFullfilled, value: self } = useFetch(selfPromise);
  useEffect(() => {
    if (!meFullfilled || !selfFullfilled) return;
    //? the app's own user model extends this lib's with its methods, and it is the one registered last
    const User = ConstantRegistry.getDatabase("user").full as typeof cnst.User;
    st.set({
      ...(me ? { me: new cnst.Admin().set(me as cnst.Admin) } : {}),
      ...(self ? { self: new User().set(self as cnst.User) } : {}),
      //? The server says this session holds no account any more, so the store must not go on showing it.
      ...(me === null && st.get().me.id ? { me: new cnst.Admin() } : {}),
      ...(self === null && st.get().self.id ? { self: new User() } : {}),
    });
  }, [meFullfilled, selfFullfilled, me, self]);
  useEffect(() => {
    if (selfId && AccountSeat.isAnother(selfId)) {
      window.location.reload();
      return;
    }
    const User = ConstantRegistry.getDatabase("user").full as typeof cnst.User;
    if (meId === null && st.get().me.id) st.set({ me: new cnst.Admin() });
    if (selfId === null && st.get().self.id) st.set({ self: new User() });
  }, [meId, selfId]);
  return null;
};
