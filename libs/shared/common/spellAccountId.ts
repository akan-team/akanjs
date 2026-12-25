const address = /^[^\s:@]+@[^\s:@]+$/;

//? The mail standard lets a host tell `Kang@` from `kang@`; none in wide use does, and a phone types the capital itself.
//? An SSO row's `<provider>:<id>`, or any id that is no address, is compared as it is.
export const spellAccountId = (accountId: string) => {
  const trimmed = accountId.trim();
  return address.test(trimmed) ? trimmed.toLowerCase() : accountId;
};

/** What a row most likely holds for this id: as typed, as new ones are stored, or with the capital a phone types first. */
export const accountIdSpellingsOf = (accountId: string) => {
  const spelled = spellAccountId(accountId);
  if (!address.test(spelled)) return [accountId];
  return [...new Set([accountId, spelled, `${spelled.charAt(0).toUpperCase()}${spelled.slice(1)}`])];
};
