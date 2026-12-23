const gmailDomains = new Set(["gmail.com", "googlemail.com"]);

//? Mail for `name+tag@` lands in `name@`; Gmail also reads past dots and answers on googlemail.com. One mailbox each.
export const foldAccountId = (accountId: string) => {
  const lowered = accountId.toLowerCase();
  const at = lowered.lastIndexOf("@");
  const domain = lowered.slice(at + 1);
  if (at < 1 || !domain || lowered.indexOf("@") !== at || /[\s:]/.test(lowered)) return lowered;
  const isGmail = gmailDomains.has(domain);
  const [untagged = ""] = lowered.slice(0, at).split("+");
  const name = isGmail ? untagged.replaceAll(".", "") : untagged;
  return name ? `${name}@${isGmail ? "gmail.com" : domain}` : lowered;
};
