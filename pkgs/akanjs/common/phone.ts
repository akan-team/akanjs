//? E.164 gives a number at most fifteen digits, its country's code first.
const abroad = /^\+[1-9](?:[\s().-]*\d){6,14}$/;
const korean = /^(?:02|0\d{2,3}|[1-9]\d)-\d{3,4}-\d{4}$/;
/** A Korean number with its dashes, or any country's behind `+` and its code. */
export const isPhoneNumber = (phone?: string | null) => !!phone && (korean.test(phone) || abroad.test(phone));

const splitByLength = (value: string) => {
  if (!value) return "";
  if (value.length === 10) return value.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3");
  else if (value.length === 13) return value.replace(/-/g, "").replace(/(\d{3})(\d{4})(\d{4})/, "$1-$2-$3");
  else return value;
};

//? Seoul's area code has two digits and the relay numbers of 050x have four in front, where every other number has three.
const seoulOrRelay = /^(02|050\d)(\d{3,4})(\d{4})$/;
/** Writes the dashes of a Korean number, as it is typed or once it is whole; any other text stays as it is. */
export const formatPhone = (value: string) => {
  //? A lone dash is what a person deleting them has left: writing the other one back would undo each press.
  if (/^\d+-\d+$/.test(value)) return value;
  const text = splitByLength(value);
  return (
    seoulOrRelay
      .exec(text.replace(/[\s().-]/g, ""))
      ?.slice(1)
      .join("-") ?? text
  );
};
