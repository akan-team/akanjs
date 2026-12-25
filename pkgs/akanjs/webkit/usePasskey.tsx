"use client";
import { useEffect, useState } from "react";
import { PasskeyCeremony } from "./PasskeyCeremony";

/**
 * Makes and uses passkeys in the browser. `create` and `get` take the server's options and answer what the server
 * checks, or `null` when the person closed the sheet. `isSupported` turns true once the page runs, never in a native app.
 */
export const usePasskey = () => {
  const [ceremony] = useState(() => new PasskeyCeremony());
  const [isSupported, setIsSupported] = useState(false);

  useEffect(() => {
    setIsSupported(PasskeyCeremony.isSupported());
    return () => ceremony.cancel();
  }, []);

  const create = async (options: PublicKeyCredentialCreationOptionsJSON) => await ceremony.create(options);

  /** `autofill` waits under the field marked `autocomplete="username webauthn"`; the next `get` or `create` ends it. */
  const get = async (options: PublicKeyCredentialRequestOptionsJSON, { autofill = false } = {}) =>
    await ceremony.get(options, { autofill });

  return { isSupported, create, get };
};
