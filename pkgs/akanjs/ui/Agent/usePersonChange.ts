"use client";
import { useEffect, useRef } from "react";
import { sessionPerson } from "../../client/sessionIdentity";

export const isNobody = (person: string) => person === "anon";

/** Told as another person, or nobody, is signed in; a refreshed token, a new name or a role added is the same person. */
export const usePersonChange = (onChange: (left: string, signedIn: string) => void, isWatched = true) => {
  const held = useRef(onChange);
  held.current = onChange;
  useEffect(() => {
    if (!isWatched) return;
    let person = sessionPerson();
    const recheck = () => {
      const signedIn = sessionPerson();
      if (signedIn === person) return;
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
