import { t } from "./i18n.ts";

export const imageExtensions = ["png", "jpg", "jpeg", "webp", "gif"];
export function hasImageExtension(name: string) {
  const dot = name.lastIndexOf(".");
  return dot >= 0 && imageExtensions.includes(name.slice(dot + 1).toLowerCase());
}
export function isImage(file: File) {
  return file.type.startsWith("image/") || hasImageExtension(file.name);
}

export function pastedImages(clipboard: DataTransfer) {
  const files = Array.from(clipboard.files).filter(isImage);
  if (!files.length) {
    for (const item of Array.from(clipboard.items)) {
      const file = item.kind === "file" && item.getAsFile();
      if (file && isImage(file)) files.push(file);
    }
  }
  return files;
}

export const imageBase64 = (file: File) => fileBase64(file, t("Could not read image."));

export function fileBase64(file: File, error = t("Could not read file.")) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reader.onabort = () => reject(Error(error));
    reader.readAsDataURL(file);
  });
}
