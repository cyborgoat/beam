const key = "beam.askWidth";
export const defaultSideWidth = 320;
export const widthEvent = "beam:ask-width";
export const clampWidth = (n: number) => Math.round(Math.max(300, Math.min(520, n)));

export function sideWidth() {
  try { return clampWidth(Number(localStorage.getItem(key)) || defaultSideWidth); }
  catch { return defaultSideWidth; }
}

export function setSideWidth(width: number) {
  try { localStorage.setItem(key, String(width)); } catch { /* Session only */ }
  window.dispatchEvent(new CustomEvent(widthEvent, { detail: width }));
}
