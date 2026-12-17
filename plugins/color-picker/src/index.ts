import { defineCommand, definePlugin, type FormField } from "@beam/plugin-sdk";
import { formats } from "./colors";

type Format = "HEX" | "RGB" | "HSL";
type State = { input: string; lastHex: string; output: Format };
const options = (["HEX", "RGB", "HSL"] as const).map(value => ({ value, label: value }));

function preferred(value: string): Format {
  return value === "RGB" || value === "HSL" ? value : "HEX";
}

const open = defineCommand<State>({
  init(ctx) {
    const start = formats(ctx.preferences.start_color || "")?.HEX ?? "#0F766E";
    const input = ctx.argument || start;
    return { input, lastHex: formats(input)?.HEX ?? start, output: preferred(ctx.preferences.default_format) };
  },
  render({ input, lastHex, output }, ctx) {
    const values = formats(input, ctx.preferences.hex_case === "Lowercase");
    const fields: FormField[] = [
      { kind: "text", id: "input", label: "HEX, RGB or HSL", value: input, autoFocus: true, maxLength: 80, placeholder: "#0F766E" },
    ];
    if (ctx.capabilities.includes("colorField")) {
      fields.push({ kind: "color", id: "picker", label: "RGB channels", value: values?.HEX ?? lastHex });
    }
    const rows = ctx.capabilities.includes("formOutputs");
    if (!rows) fields.push({ kind: "select", id: "output", label: "Copy as", value: output, options, style: "segmented" });
    const actions = options.map(({ value }) => ({ id: value, label: "Copy " + value, icon: "copy" }));
    return {
      kind: "form", title: "Color Picker & Converter", fields,
      outputs: rows && values ? actions.map(action => ({
        label: action.id, value: values[action.id], action, highlighted: action.id === output,
      })) : undefined,
      notice: !rows && values ? Object.values(values).join("   ·   ") : undefined,
      errors: values ? undefined : { input: "Try #08F, rgb(0, 136, 255) or hsl(208, 100%, 50%)." },
      submitActionId: "copy", submitLabel: "Copy " + output,
      actions: rows ? actions.filter(action => action.id !== output) : actions,
    };
  },
  async onEvent(event, state, ctx) {
    if (event.type === "pop") return ctx.popToRoot();
    if (event.type === "preferences_change") return { ...state, output: preferred(ctx.preferences.default_format) };
    if (event.type === "form_change") {
      if (event.fieldId === "output") return { ...state, output: preferred(event.value) };
      const hex = formats(event.value, ctx.preferences.hex_case === "Lowercase")?.HEX;
      return { ...state, input: event.fieldId === "picker" && hex ? hex : event.value, lastHex: hex ?? state.lastHex };
    }
    if (event.type !== "form_submit" && event.type !== "action") return;
    const output = event.actionId === "copy" ? state.output : preferred(event.actionId);
    const result = formats(state.input, ctx.preferences.hex_case === "Lowercase")?.[output];
    if (!result) return ctx.showToast("Enter a valid color first");
    await ctx.copyText(result);
    await ctx.showToast("Copied " + output);
  },
});
definePlugin({ preferredHeight: 540, commands: { open } });
