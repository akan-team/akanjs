const whitespace = /\s/;
/** The rule an `email` field of a model is saved by. */
export const isEmailShape = (value: string): boolean => {
  const at = value.indexOf("@");
  if (at < 1 || value.includes("@", at + 1) || whitespace.test(value)) return false;
  const dot = value.indexOf(".", at + 2);
  return dot !== -1 && dot < value.length - 1;
};

//? In a mail header each of these ends an address or starts the next: a letter to `a<b@c.com>` goes to b@c.com.
const headerMarks = /[<>(),;:"\\[\]]/;
export const isEmail = (email?: string | null) => !!email && isEmailShape(email) && !headerMarks.test(email);
