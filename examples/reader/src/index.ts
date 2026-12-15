import { definePlugin, defineCommand, iconPicker } from "@beam/plugin-sdk";

type State = { icon: string; page: "markdown" | "code" | "settings" | "error" | "loading" };

definePlugin({
  commands: {
    read: defineCommand<State>({
      init: () => ({ icon: "book", page: "markdown" }),
      render({ icon, page }, ctx) {
        if (page === "settings")
          return {
            kind: "form",
            title: "Reader appearance",
            fields: [iconPicker("icon", "Badge icon", icon)],
            submitLabel: "Done",
            submitActionId: "done",
          };
        const code = page === "code";
        const status =
          page === "loading" || page === "error"
            ? {
                kind: page,
                message:
                  page === "loading" ? "Loading example…" : "Example unavailable. Press Enter to retry.",
              }
            : undefined;
        const format = code ? "code" : "markdown";
        const primaryAction = status
          ? { id: "markdown", label: "Retry" }
          : code
            ? { id: "markdown", label: "Read article" }
            : { id: "code", label: "View code" };
        return {
          kind: "detail",
          title: "Reader",
          badge: { icon, label: "Demo" },
          metadata: [],
          bodyFormat: ctx.capabilities.includes(format) ? format : "text",
          language: "typescript",
          lineNumbers: true,
          status,
          body:
            status?.message ??
            (code
              ? "const greet = (name: string) => {\n  return `Hello, ${name}!`;\n};"
              : "# Reading in Beam\n\nUse **Enter** to inspect the source. Open **Actions** to customize the badge or simulate a failed load.\n\n> Everything runs locally.\n\n| Key | Result |\n| --- | --- |\n| Enter | Switch view |\n| Escape | Exit |"),
          primaryAction,
          actions: [
            primaryAction,
            { id: "settings", label: "Change icon", icon: "star" },
            { id: "loading", label: "Simulate load error" },
          ],
        };
      },
      async onEvent(event, state, ctx) {
        if (event.type === "pop" && state.page !== "settings") return ctx.popToRoot();
        if (event.type === "form_change") return { ...state, icon: event.value };
        if (event.type === "form_submit" || event.type === "pop") return { ...state, page: "markdown" };
        if (event.type !== "action") return;
        const page = event.actionId;
        if (page === "loading") {
          state.page = "loading";
          ctx.rerender();
          await new Promise((resolve) => setTimeout(resolve, 700));
          return { ...state, page: "error" };
        }
        if (page === "code" || page === "settings" || page === "markdown") return { ...state, page };
      },
    }),
  },
});
