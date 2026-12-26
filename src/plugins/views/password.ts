import { t } from "../../i18n.ts";
export const groups = {
  Uppercase: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  Lowercase: "abcdefghijklmnopqrstuvwxyz",
  Numbers: "0123456789",
  Symbols: "!@#$%^&*()-_=+[]{}:,.?",
};

// Reject the incomplete final bucket so every index has the same probability.
function randomIndex(limit: number) {
  const sample = new Uint8Array(1);
  do crypto.getRandomValues(sample); while (sample[0] >= 256 - (256 % limit));
  return sample[0] % limit;
}

export function generatePassword(length: number, enabled: (keyof typeof groups)[], exclude: boolean) {
  if (!Number.isInteger(length) || length < 8 || length > 128 || !enabled.length || enabled.length > 4) {
    throw Error(t("Invalid password options."));
  }
  const alphabets = enabled.map(key => exclude ? groups[key].replace(/[Il1O0o]/g, "") : groups[key]);
  const pool = alphabets.join("");
  // Condition uniform strings on containing all requested groups.
  for (;;) {
    const result = Array.from({ length }, () => pool[randomIndex(pool.length)]).join("");
    if (alphabets.every(set => [...result].some(c => set.includes(c)))) return result;
  }
}
