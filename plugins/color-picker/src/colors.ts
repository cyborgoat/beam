type RGB = [number, number, number];

function parse(value: string): RGB | undefined {
  const text = value.trim();
  if (/^#?([a-f\d]{3}|[a-f\d]{6})$/i.test(text)) {
    const digits = text.replace("#", "");
    const hex = digits.length === 3 ? digits.replace(/./g, "$&$&") : digits;
    return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16)) as RGB;
  }
  const match = text.match(/^(rgb|hsl)\(\s*([^()]+?)\s*\)$/i);
  if (!match) return;
  const parts = match[2].split(/\s*,\s*|\s+/);
  if (parts.length !== 3) return;
  if (match[1].toLowerCase() === "rgb") {
    if (!parts.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255)) return;
    return parts.map(Number) as RGB;
  }
  if (!/^[+-]?\d+(?:\.\d+)?(?:deg)?$/i.test(parts[0]) ||
      !parts.slice(1).every(part => /^\d+(?:\.\d+)?%$/.test(part) && parseFloat(part) <= 100)) return;
  const [h, s, l] = parts.map(parseFloat);
  if (!Number.isFinite(h)) return;
  const hue = ((h % 360) + 360) % 360;
  const light = l / 100;
  const amplitude = s / 100 * Math.min(light, 1 - light);
  return [0, 8, 4].map(n => {
    const k = (n + hue / 30) % 12;
    return Math.round(255 * (light - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  }) as RGB;
}

export function formats(input: string, lowercase = false) {
  const rgb = parse(input);
  if (!rgb) return;
  const [r,g,b] = rgb.map(channel => channel / 255);
  const max = Math.max(r,g,b), min = Math.min(r,g,b);
  const delta = max - min, light = (max + min) / 2;
  const saturation = delta ? delta / (1 - Math.abs(2 * light - 1)) : 0;
  const sector = !delta ? 0 : max === r ? (g-b)/delta : max === g ? (b-r)/delta + 2 : (r-g)/delta + 4;
  const round = (v: number) => Number(v.toFixed(2));
  const hex = "#" + rgb.map(v => v.toString(16).padStart(2, "0")).join("");
  return {
    HEX: lowercase ? hex : hex.toUpperCase(),
    RGB: "rgb(" + rgb.join(", ") + ")",
    HSL: "hsl(" + round((sector * 60 + 360) % 360) + ", " + round(saturation * 100) + "%, " + round(light * 100) + "%)",
  };
}
