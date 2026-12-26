export type SignStep = "signin" | "accountId" | "emailCode" | "resendCode" | "password";

export interface SignProblem {
  step: SignStep;
  key: string;
  data?: Record<string, string | number>;
}

const isDictionaryKey = (key: unknown): key is string => typeof key === "string" && /^\w+(\.\w+)+$/.test(key);

export const signProblemOf = (step: SignStep, error: unknown): SignProblem => {
  const { error: key, data } = (error ?? {}) as { error?: unknown; data?: Record<string, string | number> };
  if (!isDictionaryKey(key)) return { step, key: "user.signFailed" };
  return data ? { step, key, data } : { step, key };
};
