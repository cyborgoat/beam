// Shared by the composer and the built-in worker. Base64 URLs are ASCII.
// This allowance is separate from text, page and tool budgets.
export const imageBudget = 4 * 1024 * 1024;

type Still = { dataUrl: string; thumbnail: string };
export function imageBytes(images: Still[] = []) {
  return images.reduce((size, image) => size + image.dataUrl.length + image.thumbnail.length, 0);
}

// Count names, dimensions and JSON structure without serializing megabytes
// of image data each time the user opens a conversation or edits a draft.
export function textBytes(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value, (key, item) =>
    key === "dataUrl" || key === "thumbnail" ? "" : item)).length;
}
