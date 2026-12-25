export * from "./schema.js";
export * from "./widgets.js";
export type { SearchItem, RegisteredCommands, RegisteredCommandInput, SearchContext, SearchResult, SearchHandler, SearchAction } from "./search.js";
import type { Reminder } from "./schema.js";

/** Save the result with storage.setJson or an approved storage change.
 * The schedule replaces all previous reminders for this record atomically. */
export function withReminders<T extends object>(data: T, reminders: readonly Reminder[]) {
  return { ...data, $beamReminders: reminders };
}
export * from "./tools.js";
export * from "./review.js";
export { readListPreference, saveListPreference } from "./listPreference.js";
export { shortcuts } from "./shortcuts.js";
export * from "./runtime.js";
export { parseChecklist, validMessage, validToolReview, viewError, validateRpc, rpcContract, rpcTimeoutMs } from "./protocol.js";
export * from "./icons.js";
export { parseTags, type MarkdownDocument, type MarkdownInput, libraryFilter, matchesQuery, type NoteItem, type NoteResults, type NoteDocument } from "./library.js";
