//? The spelling the sign-in screens send, so accounts found by number stay found: 010-1234-5678, or +1... for abroad.
export const spellPhone = (phone: string) => {
  const compact = phone
    .replace(/[\s().-]/g, "")
    .replace(/^00/, "+")
    .replace(/^\+820?/, "0");
  return compact.replace(/^(0\d{2})(\d{3,4})(\d{4})$/, "$1-$2-$3");
};

/** What a row may hold for this number: `spellPhone`'s form, or one stored as typed before numbers were spelled alike. */
export const phoneSpellingsOf = (phone: string) => {
  const spelled = spellPhone(phone);
  const digits = spelled.replaceAll("-", "");
  return [...new Set([spelled, phone, digits, ...(digits.startsWith("0") ? [`+82${digits.slice(1)}`] : [])])];
};
