export const aliasToken = value => typeof value === "string" && /^[a-z][a-z0-9_-]{0,31}$/i.test(value);
