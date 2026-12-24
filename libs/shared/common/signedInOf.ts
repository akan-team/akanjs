const noAccountStatuses: unknown[] = [401, 403, 404];

/** The account the server answers with: `null` when it says there is none, `undefined` when it gave no answer, as on a
 * lost network, which must sign nobody out. */
export const signedInOf = async <Account>(read: () => Promise<Account | null>): Promise<Account | null | undefined> => {
  try {
    return await read();
  } catch (error) {
    return noAccountStatuses.includes((error as { statusCode?: unknown } | null)?.statusCode) ? null : undefined;
  }
};
