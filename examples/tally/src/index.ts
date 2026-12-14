import { defineCommand, definePlugin, type ActionItem } from "@beam/plugin-sdk";

const increment: ActionItem = {
  id: "increment",
  label: "Add One",
  icon: "plus-circle",
  keybinding: "mod+shift+KeyI",
};

const reset: ActionItem = {
  id: "reset",
  label: "Reset Count",
  style: "destructive",
  confirmation: {
    title: "Reset the count?",
    description: "The counter will return to zero.",
    confirmLabel: "Reset",
  },
};

definePlugin({
  commands: {
    show: defineCommand<number>({
      async init(ctx) {
        return (await ctx.storage.getJson<number>("count")) ?? 0;
      },
      render(count, ctx) {
        return {
          kind: "detail",
          title: ctx.preferences.label || "Count",
          metadata: [{ label: "Total", value: String(count) }],
          primaryAction: increment,
          actions: [increment, reset],
        };
      },
      async onEvent(event, count, ctx) {
        if (event.type === "pop") {
          await ctx.popToRoot();
          return;
        }
        if (event.type !== "action") return;

        let next: number;
        if (event.actionId === increment.id) next = count + 1;
        else if (event.actionId === reset.id && event.confirmed) next = 0;
        else return;

        await ctx.storage.setJson("count", next);
        return next;
      },
    }),
  },
});
