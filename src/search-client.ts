import { isTauri } from "@tauri-apps/api/core";
import type { IndexStatus } from "./bindings";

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
