import { defineCommand, definePlugin, type FormField } from "@beam/plugin-sdk";
import { formats } from "./colors";

type Format = "HEX" | "RGB" | "HSL";
type State = { input: string; output: Format };
const options = ["HEX", "RGB", "HSL"].map(value => ({ value, label: value }));

const open = defineCommand<State>({
  init: ctx => ({ input: ctx.argument || "#0F766E", output: "HEX" }),
  render({ input, output }, ctx) {
    const values = formats(input);
    const fields: FormField[] = [
      { kind: "text", id: "input", label: "HEX, RGB or HSL", value: input, autoFocus: true, maxLength: 80, placeholder: "#0F766E" },
    ];
    if (ctx.capabilities.includes("colorField")) {
      fields.push({ kind: "color", id: "picker", label: "Pick a color", value: values?.HEX ?? "#000000" });
    }
    fields.push({ kind: "select", id: "output", label: "Copy as", value: output, options, style: "segmented" });
    return {
      kind: "form", title: "Color Picker & Converter", fields,
      notice: values && Object.values(values).join("   ·   "),
      errors: values ? undefined : { input: "Try #08F, rgb(0, 136, 255) or hsl(208, 100%, 50%)." },
      submitActionId: "copy", submitLabel: "Copy " + output,
      actions: options.map(({ value }) => ({ id: value, label: "Copy " + value })),
    };
  },
  async onEvent(event, state, ctx) {
    if (event.type === "pop") return ctx.popToRoot();
    if (event.type === "form_change") {
      return event.fieldId === "output" ? { ...state, output: event.value as Format } : { ...state, input: event.value };
    }
    if (event.type !== "form_submit" && event.type !== "action") return;
    const output = event.actionId === "copy" ? state.output : event.actionId as Format;
    const result = formats(state.input)?.[output];
    if (!result) return ctx.showToast("Enter a valid color first");
    await ctx.copyText(result);
    await ctx.showToast("Copied " + output);
  },
});
definePlugin({ preferredHeight: 500, commands: { open } });
