"use client";
import { useEffect, useRef } from "react";

export const useBackOnline = (onOnline: () => void) => {
  const latest = useRef(onOnline);
  latest.current = onOnline;
  useEffect(() => {
    const tell = () => latest.current();
    window.addEventListener("online", tell);
    return () => window.removeEventListener("online", tell);
  }, []);
};
