import { defineCommand, definePlugin, type ListControl } from "@beam/plugin-sdk";
import { calculate, categoryOf, convert, editInput, selectUnit, unitName, units, type State } from "./units";

function controls({ from, to }: State): ListControl[] {
  const group = (title: string, selected: string) => ({
    title,
    options: Object.keys(units[title]).map(value => ({
      value, label: unitName(value) + " (" + value + ")", checked: selected === value,
    })),
  });
  return [
    { kind: "filter", filter: {
      id: "from", label: "From", value: from, placeholder: "Search source units…",
      groups: Object.keys(units).map(category => group(category, from)),
    } },
    { kind: "action", action: { id: "swap", label: "Swap units", icon: "arrow-left-right" }, disabled: to === "all" },
    { kind: "filter", filter: {
      id: "to", label: "To", value: to, placeholder: "Search target units…",
      groups: [
        { options: [{ value: "all", label: "All compatible units", checked: to === "all" }] },
        group(categoryOf(from), to),
      ],
    } },
  ];
}

function results(state: State, preferences: Record<string, string>) {
  const digits = Number(preferences.precision);
  return calculate(state, Number.isInteger(digits) && digits >= 1 && digits <= 15 ? digits : 10);
}

const open = defineCommand<State>({
  init(ctx) {
    const pair = convert("1 " + ctx.preferences.default_pair);
    return editInput({ input: "", from: pair?.from ?? "cm", to: pair?.to ?? "ft" }, ctx.argument ?? "");
  },
  render(state, ctx) {
    const conversion = results(state, ctx.preferences);
    const rich = ctx.capabilities.includes("listControls");
    const include = ctx.preferences.include_unit !== "false";
    const copy = { id: "copy", label: "Copy Result" };
    const numberOnly = { id: "number", label: "Copy Number Only" };
    return {
      kind: "list", title: "Unit Converter", badge: { label: "Unit Converter", icon: "calculator" },
      searchValue: state.input, searchPlaceholder: rich ? "Enter an amount or conversion…" : "180 cm to ft, 72 °F to °C, 1 GB…",
      controls: rich ? controls(state) : undefined,
      sections: conversion ? [{
        id: "results", title: conversion.category, subtitle: conversion.category === "Volume" ? "US liquid measures" : undefined,
        items: conversion.results.map(({ unit, number }) => ({
          id: conversion.from + ":" + unit, title: number + " " + unit,
          subtitle: state.to === "all" ? undefined : conversion.amount + " " + conversion.from + " → " + unit,
          meta: state.to === "all" ? unitName(unit) : undefined,
          trailingAction: rich ? { ...(include ? copy : numberOnly), icon: "copy" } : undefined,
          primaryAction: include ? copy : numberOnly, actions: [include ? numberOnly : copy],
        })),
      }] : [],
      emptyState: {
        title: state.input ? "Check the amount and units" : "Convert a measurement",
        description: rich ? "Enter a number or try 180 cm to ft. Type 5 kg to see all compatible units."
          : "Try 180 cm to ft, 32 F to C or 5 kg. Leave out the target to see all conversions.",
      },
    };
  },
  async onEvent(event, state, ctx) {
    if (event.type === "pop") return ctx.popToRoot();
    if (event.type === "search_change") return editInput(state, event.value);
    if (event.type === "filter_change") return selectUnit(state, event.filterId, event.value);
    if (event.type !== "action") return;
    if (event.actionId === "swap") return selectUnit(state, "swap");
    const result = results(state, ctx.preferences)?.results.find(r => state.from + ":" + r.unit === event.itemId);
    if (!result) return;
    await ctx.copyText(event.actionId === "number" ? result.number : result.number + " " + result.unit);
    await ctx.showToast("Copied");
  },
});
definePlugin({ commands: { open } });
