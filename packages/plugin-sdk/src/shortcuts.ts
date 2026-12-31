// Use these values in ActionItem.keybinding for platform-aware shortcuts.
const mac = /Mac/.test(navigator.platform);

export const shortcuts = {
  new: "mod+KeyN",
  open: "mod+KeyO",
  edit: "mod+KeyE",
  save: "mod+KeyS",
  submit: "mod+Enter",
  copy: "mod+KeyC",
  duplicate: "mod+KeyD",
  refresh: "mod+KeyR",
  search: "mod+KeyF",
  filter: "mod+shift+KeyF",
  delete: mac ? "mod+Backspace" : "Delete",
  // Return is already the primary action in Beam lists.
  rename: mac ? undefined : "F2",
} as const;
