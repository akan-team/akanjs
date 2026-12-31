"use client";
import { useEffect, useRef } from "react";
import { lastSignedIn } from "../../client/pagePeople";
import { sessionPerson } from "../../client/sessionIdentity";

export const isNobody = (person: string) => person === "anon";

interface PersonChangeOption {
  isWatched?: boolean;
  /** Where a session that ended by itself is no change until somebody else signs in: its person mostly comes back. */
  outlastsSession?: boolean;
}

/** Told as another person, or nobody, is signed in; a refreshed token, a new name or a role added is the same person. */
export const usePersonChange = (
  onChange: (left: string, signedIn: string) => void,
  { isWatched = true, outlastsSession = false }: PersonChangeOption = {},
) => {
  const held = useRef(onChange);
  held.current = onChange;
  useEffect(() => {
    if (!isWatched) return;
    let person = sessionPerson();
    const recheck = () => {
      const signedIn = sessionPerson();
      if (signedIn === person || (outlastsSession && isNobody(signedIn) && lastSignedIn() !== "")) return;
      const left = person;
      person = signedIn;
      held.current(left, signedIn);
    };
    window.addEventListener("akan:auth", recheck);
    window.addEventListener("focus", recheck);
    return () => {
      window.removeEventListener("akan:auth", recheck);
      window.removeEventListener("focus", recheck);
    };
  }, [isWatched]);
};
