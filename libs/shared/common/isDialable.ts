export const isDialable = (phone: string) => phone.length <= 30 && /^\+?\d{7,15}$/.test(phone.replace(/[\s().-]/g, ""));
