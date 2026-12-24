export const isPhoneNumber = (phone?: string | null) => {
  if (!phone) return false;
  const comp = phone.startsWith("0") ? phone.slice(1) : phone;
  const regExp1 = /^\(?([0-9]{2})\)?[-. ]?([0-9]{4})[-. ]?([0-9]{4})$/;
  const regExp2 = /^\(?([0-9]{2})\)?[-. ]?([0-9]{3})[-. ]?([0-9]{4})$/;
  return (regExp1.test(comp) || regExp2.test(comp)) && phone.split("-").length === 3;
};

export const formatPhone = (value: string) => {
  if (!value) return "";
  //? A contact card writes Korea's code in place of the first zero, and may wrap the number in invisible direction marks.
  const national = value.replace(/\p{Cf}/gu, "").replace(/^\s*\+82[\s().\-0]*(?=[1-9])/, "0");
  const digits = national.replace(/[\s().-]/g, "");
  //? A lone dash is what a person deleting them has left: writing the other one back would undo each press.
  if (/^\d+-\d+$/.test(national)) return national;
  if (/^0\d{10}$/.test(digits)) return digits.replace(/^(\d{3})(\d{4})(\d{4})$/, "$1-$2-$3");
  if (/^\d{10}$/.test(digits) && !national.includes("-")) return digits.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");
  return national;
};
