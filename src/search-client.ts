import { isTauri } from "@tauri-apps/api/core";
import type { IndexStatus, LauncherResponse, SearchScope } from "./bindings";

export const initialIndexStatus: IndexStatus = {
  roots: [],
  application_roots: [],
  custom_application_roots: [],
  indexing: isTauri(),
  app_count: 0,
  file_count: 0,
  available_scopes: ["all", "apps", "files", "images"],
  filters: {
    applications: true,
    folders: true,
    documents: true,
    text: true,
    images: true,
    audio: false,
    videos: false,
    archives: false,
    search_all_files: false,
    custom_extensions: [],
  },
  error: null,
};

export type Search = { term: string; scope: SearchScope };
export type SearchReply =
  | { search: Search; result: LauncherResponse; error?: never }
  | { search: Search; error: string; result?: never };

// Previous rows may stay visible while a new query loads. A failure belongs
// only to its own request, even if the user later retypes the same query.
export function searchFeedback(search: Search, reply: SearchReply | undefined, index: IndexStatus) {
  const awaiting = !!search.term && reply?.search !== search;
  const error = reply?.search === search ? reply.error : undefined;
  const offerFolder = !!search.term && !awaiting && !error && !index.indexing && !index.roots.length
    && search.scope !== "apps" && index.available_scopes.includes("files");
  return { awaiting, error, offerFolder };
}
