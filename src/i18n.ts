import type { Language } from "./bindings";
import native from "./i18n/native.json" with { type: "json" };
import { messages } from "./i18n/zh-CN.ts";

// Only use English interface strings as keys. Commands and user content pass through unchanged.
const catalog = { ...native, ...messages };
export let locale: Exclude<Language, "system"> = "en";

export function t(key: keyof typeof catalog, ...values: unknown[]): string {
  const text = locale === "zh-CN" ? catalog[key] : key;
  return values.length ? text.replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)])) : text;
}

export function label(source: string) {
  return Object.hasOwn(catalog, source) ? t(source as keyof typeof catalog) : source;
}

export function applyLocale(value: string) {
  locale = value === "zh-CN" ? value : "en";
  if (typeof document !== "undefined") document.documentElement.lang = locale;
}
