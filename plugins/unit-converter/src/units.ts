// Each factor maps one unit to the base unit in its group.
export const units: Record<string, Record<string, number>> = {
  Length: { m: 1, km: 1000, cm: 0.01, mm: 0.001, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344 },
  Mass: { kg: 1, g: 0.001, mg: 0.000001, lb: 0.45359237, oz: 0.028349523125, t: 1000 },
  Temperature: { "°C": 1, "°F": 5 / 9, K: 1 },
  Area: { "m²": 1, "km²": 1e6, "ft²": 0.09290304, "mi²": 2589988.110336, ha: 10000, acre: 4046.8564224 },
  Volume: { L: 1, mL: 0.001, "m³": 1000, gal: 3.785411784, qt: 0.946352946, cup: 0.2365882365, "fl oz": 0.0295735295625 },
  Speed: { "m/s": 1, "km/h": 1 / 3.6, mph: 0.44704, kn: 1852 / 3600 },
  Time: { s: 1, ms: 0.001, min: 60, h: 3600, d: 86400, wk: 604800 },
  Data: { B: 1, kB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, TiB: 1024 ** 4 },
};

const aliases: Record<string, string> = {
  meter: "m", metre: "m", centimeter: "cm", millimeter: "mm", kilometer: "km", kilometre: "km",
  inch: "in", inches: "in", foot: "ft", feet: "ft", yard: "yd", mile: "mi",
  kilogram: "kg", gram: "g", pound: "lb", lbs: "lb", ounce: "oz",
  c: "°C", f: "°F", celsius: "°C", fahrenheit: "°F", kelvin: "K",
  liter: "L", litre: "L", gallon: "gal", quart: "qt", kph: "km/h", kmh: "km/h", knot: "kn",
  second: "s", minute: "min", hr: "h", hour: "h", day: "d", week: "wk", byte: "B",
};
const offsets: Record<string, number> = { "°F": 32, K: 273.15 };

function symbol(raw: string) {
  const key = raw.trim().toLowerCase().replace(/\^?2$/, "²").replace(/\^?3$/, "³");
  return Object.values(units).flatMap(Object.keys).find(s => s.toLowerCase() === key)
    ?? aliases[key] ?? aliases[key.replace(/s$/, "")] ?? key;
}

export function convert(query: string, precision = 10) {
  const match = query.trim().match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(.+?)(?:\s+(?:to|in|into)\s+|\s*(?:->|=|→)\s*)(.+)$/i)
    ?? query.trim().match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(.+)$/i);
  if (!match || !Number.isFinite(Number(match[1]))) return;
  const from = symbol(match[2]);
  const to = match[3] && symbol(match[3]);
  const group = Object.entries(units).find(([, factors]) => Object.hasOwn(factors, from));
  if (!group || (to && !Object.hasOwn(group[1], to))) return;
  const [category, factors] = group;
  const base = (Number(match[1]) - (offsets[from] ?? 0)) * factors[from];
  const targets = to ? [to] : Object.keys(factors).filter(unit => unit !== from);
  const results = targets.map(unit => {
    const value = base / factors[unit] + (offsets[unit] ?? 0);
    return { unit, number: String(Number(value.toPrecision(precision))) };
  });
  if (results.some(item => !Number.isFinite(Number(item.number)))) return;
  return { category, amount: match[1], from, to: to || "all", results };
}

const names: Record<string, string> = {
  m: "Meter", km: "Kilometer", cm: "Centimeter", mm: "Millimeter", in: "Inch", ft: "Foot", yd: "Yard", mi: "Mile",
  kg: "Kilogram", g: "Gram", mg: "Milligram", lb: "Pound", oz: "Ounce", t: "Metric ton",
  "°C": "Celsius", "°F": "Fahrenheit", K: "Kelvin",
  "m²": "Square meter", "km²": "Square kilometer", "ft²": "Square foot", "mi²": "Square mile",
  ha: "Hectare", acre: "Acre", L: "Liter", mL: "Milliliter", "m³": "Cubic meter", gal: "US gallon",
  qt: "US quart", cup: "US cup", "fl oz": "US fluid ounce",
  "m/s": "Meters per second", "km/h": "Kilometers per hour", mph: "Miles per hour", kn: "Knot",
  s: "Second", ms: "Millisecond", min: "Minute", h: "Hour", d: "Day", wk: "Week",
  B: "Byte", kB: "Kilobyte", MB: "Megabyte", GB: "Gigabyte", TB: "Terabyte",
  KiB: "Kibibyte", MiB: "Mebibyte", GiB: "Gibibyte", TiB: "Tebibyte",
};

export const unitName = (unit: string) => names[unit];
export const categoryOf = (unit: string) => Object.keys(units).find(key => Object.hasOwn(units[key], unit))!;
export type State = { input: string; from: string; to: string };
const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

export function editInput(state: State, input: string): State {
  const parsed = convert(input);
  return parsed ? { input, from: parsed.from, to: parsed.to } : { ...state, input };
}

export function selectUnit(state: State, control: string, unit = ""): State {
  const input = convert(state.input)?.amount ?? state.input;
  if (control === "swap") return state.to === "all" ? state : { input, from: state.to, to: state.from };
  if (control === "to") return { ...state, input, to: unit };
  const compatible = categoryOf(unit) === categoryOf(state.to) && state.to !== unit;
  return { input, from: unit, to: compatible ? state.to : "all" };
}

export function calculate(state: State, precision: number) {
  const { input, from, to } = state;
  const query = numeric.test(input.trim()) ? input + " " + from + (to === "all" ? "" : " to " + to) : input;
  return convert(query, precision);
}
