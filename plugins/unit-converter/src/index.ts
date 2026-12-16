import { defineCommand, definePlugin } from "@beam/plugin-sdk";
import { convert } from "./units";

const open = defineCommand<string>({
  init: ctx => ctx.argument ?? "",
  render(query) {
    const conversion = convert(query);
    return {
      kind: "list", title: "Unit Converter", badge: { label: "Unit Converter", icon: "calculator" },
      searchValue: query, searchPlaceholder: "180 cm to ft, 72 °F to °C, 1 GB…",
      sections: conversion ? [{
        id: "results", title: conversion.category, subtitle: conversion.category === "Volume" ? "US liquid measures" : undefined,
        items: conversion.results.map(({ unit, number }) => ({
          id: unit, title: number + " " + unit, subtitle: query,
          primaryAction: { id: "copy", label: "Copy Result" },
          actions: [{ id: "number", label: "Copy Number Only" }],
        })),
      }] : [],
      emptyState: { title: query ? "Enter compatible units" : "Convert a measurement",
        description: "Try 180 cm to ft, 32 F to C or 5 kg. Leave out the target to see all conversions." },
    };
  },
  async onEvent(event, query, ctx) {
    if (event.type === "pop") return ctx.popToRoot();
    if (event.type === "search_change") return event.value;
    if (event.type !== "action") return;
    const result = convert(query)?.results.find(r => r.unit === event.itemId);
    if (!result) return;
    await ctx.copyText(event.actionId === "number" ? result.number : result.number + " " + result.unit);
    await ctx.showToast("Copied");
  },
});
definePlugin({ commands: { open } });
