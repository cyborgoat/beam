import { t } from "./i18n.ts";

export const imageExtensions = ["png", "jpg", "jpeg", "webp", "gif"];
export function isImage(file: File) {
  return file.type.startsWith("image/") ||
    (file.name.includes(".") && imageExtensions.includes(file.name.split(".").pop()!.toLowerCase()));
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

export function imageBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reader.onabort = () => reject(Error(t("Could not read image.")));
    reader.readAsDataURL(file);
  });
}
