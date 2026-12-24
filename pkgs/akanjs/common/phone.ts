//? E.164 gives a number at most fifteen digits, its country's code first.
const abroad = /^\+[1-9](?:[\s().-]*\d){6,14}$/;
const korean = /^(?:02|0\d{2,3}|[1-9]\d)-\d{3,4}-\d{4}$/;
/** A Korean number with its dashes, or any country's behind `+` and its code. */
export const isPhoneNumber = (phone?: string | null) => !!phone && (korean.test(phone) || abroad.test(phone));

export const formatPhone = (value: string) => {
  if (!value) return "";
  if (value.length === 10) return value.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3");
  else if (value.length === 13) return value.replace(/-/g, "").replace(/(\d{3})(\d{4})(\d{4})/, "$1-$2-$3");
  else return value;
};
