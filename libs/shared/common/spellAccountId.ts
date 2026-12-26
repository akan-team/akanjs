const address = /^[^\s:@]+@[^\s:@]+$/;

//? The mail standard lets a host tell `Kang@` from `kang@`; none in wide use does, and a phone types the capital itself.
//? A to Z only: a database's `lower()` and JavaScript disagree on every other letter.
//? An SSO row's `<provider>:<id>`, or any id that is no address, is compared as it is.
export const spellAccountId = (accountId: string) => {
  const trimmed = accountId.trim();
  return address.test(trimmed) ? trimmed.replace(/[A-Z]/g, (letter) => letter.toLowerCase()) : accountId;
};

/** What a row most likely holds for this id: as typed, as new ones are stored, or with the capital a phone types first. */
export const accountIdSpellingsOf = (accountId: string) => {
  const spelled = spellAccountId(accountId);
  if (!address.test(spelled)) return [accountId];
  return [...new Set([accountId, spelled, spelled.replace(/^[a-z]/, (letter) => letter.toUpperCase())])];
};
