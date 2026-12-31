"use client";
import type { AgentSession } from "use-agentic";
import { ownHistoryOf } from "./agentSessionOf";
import { forgetOtherAccounts } from "./agentTranscripts";
import { usePersonChange } from "./usePersonChange";

export const useAccountBoundSession = (session: AgentSession | null) =>
  usePersonChange(
    (_left, signedIn) => {
      //? An app's history keeps what it stored; only the web-storage transcript this session wrote is cleared.
      void session?.reset({ keepHistory: true }).then(() => ownHistoryOf(session)?.clear());
      forgetOtherAccounts(signedIn);
    },
    { isWatched: !!session },
  );
