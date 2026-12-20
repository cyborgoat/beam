// Keep the transport, history scope and credential binding on the same exact URL.
export function endpointBase(value: string, suffix: string) {
  return suffix && value.endsWith(suffix) ? value.slice(0, -suffix.length) : value;
}

export function resolveEndpoint(input: string, suffix: string) {
  const raw = input.trim();
  if (!/^https?:\/\/[^/]/i.test(raw) || /[?#\\\s]/.test(raw)) return;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.port === "0") return;
    const path = url.pathname.replace(/\/+$/, "");
    url.pathname = path.endsWith(suffix) ? path : path + suffix;
    if (url.href.length <= 1024) return url.href;
  } catch {
    return;
  }
}
