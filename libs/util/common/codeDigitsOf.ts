export const codeDigitsOf = (text: string, num: number) => {
  const whole = text.match(/\d+/g)?.find((run) => run.length === num);
  return whole ?? text.replace(/\D/g, "").slice(0, num);
};
