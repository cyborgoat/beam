import { messages } from "./zh-CN";

export type Locale = "en" | "zh-CN";
export type LanguageProps = { locale?: Locale };
export type Translator = (key: keyof typeof messages, ...values: (string | number)[]) => string;

// Resolve from the current page, so simultaneous static builds never share mutable locale state.
export function translator(locale: Locale): Translator {
  return (key, ...values) => {
    const text = locale === "zh-CN" ? messages[key] : key;
    return values.length ? text.replace(/\{(\d+)\}/g, (_, i) => String(values[Number(i)])) : text;
  };
}

function pagePath(path: string) {
  const [pathname] = path.split(/[?#]/, 1);
  const page = pathname.replace(/^\/zh-CN(?=\/|$)/, "") || "/";
  const translated = page === "/" || /^\/plugins(?:\/[\w-]+)?\/?$/.test(page);
  return { page, translated, suffix: path.slice(pathname.length) };
}

export function hasTranslation(path: string) {
  return pagePath(path).translated;
}

// Localize only site pages. Media, catalog paths, and download URLs stay independent of language.
export function localizedPath(path: string, locale: Locale) {
  const { page, translated, suffix } = pagePath(path);
  if (locale === "en" || !translated) return page + suffix;
  return (page === "/" ? "/zh-CN" : "/zh-CN" + page) + suffix;
}
