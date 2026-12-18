import type { TransformView } from "@beam/plugin-sdk";

/** Preserve toolbar order. Only move an unambiguous pair of choices into split panes. */
export function splitControls(view: TransformView) {
  const controls = view.controls ?? [];
  if (view.layout !== "split" || (controls.length !== 2 && controls.length !== 3)) return;
  const input = controls[0];
  const result = controls[controls.length - 1];
  const between = controls.length === 3 ? controls[1] : undefined;
  if (input.kind !== "combobox" || result.kind !== "combobox" ||
      (between && between.kind !== "action")) return;
  return { input, result, between };
}
