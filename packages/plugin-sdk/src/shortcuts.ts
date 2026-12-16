// Workers and the host use the same platform conventions. Keep the v1 string
// format so older hosts can still display these actions and run modified keys.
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
  delete: mac ? "mod+Backspace" : "Delete",
  // Return is already the primary action in Beam lists.
  rename: mac ? undefined : "F2",
} as const;
