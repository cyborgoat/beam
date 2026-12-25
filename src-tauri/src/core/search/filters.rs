use super::{IndexedItem, ItemKind, SearchScope};
use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum FileCategory {
    App,
    Folder,
    Document,
    Text,
    Image,
    Audio,
    Video,
    Archive,
    Other,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize, Type)]
pub struct SearchFilters {
    pub applications: bool,
    pub folders: bool,
    pub documents: bool,
    pub text: bool,
    pub images: bool,
    pub audio: bool,
    pub videos: bool,
    pub archives: bool,
    pub search_all_files: bool,
    pub custom_extensions: Vec<String>,
}

impl Default for SearchFilters {
    fn default() -> Self {
        Self {
            applications: true,
            folders: true,
            documents: true,
            text: true,
            images: true,
            audio: false,
            videos: false,
            archives: false,
            search_all_files: false,
            custom_extensions: Vec::new(),
        }
    }
}

impl SearchFilters {
    pub fn available_scopes(&self) -> Vec<SearchScope> {
        let media_scopes = [
            (SearchScope::Images, FileCategory::Image, self.images),
            (SearchScope::Audio, FileCategory::Audio, self.audio),
            (SearchScope::Videos, FileCategory::Video, self.videos),
        ];
        let mut scopes = vec![SearchScope::All];
        if self.applications {
            scopes.push(SearchScope::Apps);
        }
        if self.folders
            || self.documents
            || self.text
            || self.images
            || self.audio
            || self.videos
            || self.archives
            || self.search_all_files
            || !self.custom_extensions.is_empty()
        {
            scopes.push(SearchScope::Files);
        }
        for (scope, category, enabled) in media_scopes {
            if enabled
                || self.search_all_files
                || self
                    .custom_extensions
                    .iter()
                    .any(|extension| classify_file(ItemKind::File, Some(extension)) == category)
            {
                scopes.push(scope);
            }
        }
        scopes
    }

    pub fn normalized(mut self) -> Self {
        let mut seen = Vec::with_capacity(self.custom_extensions.len());
        for raw in self.custom_extensions.drain(..) {
            for part in raw.split(|ch: char| ch == ',' || ch.is_whitespace() || ch == ';') {
                let cleaned = part.trim().trim_start_matches('.').to_ascii_lowercase();
                if cleaned.is_empty()
                    || cleaned.len() > 32
                    || !cleaned
                        .chars()
                        .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' || ch == '+')
                {
                    continue;
                }
                if !seen.contains(&cleaned) {
                    seen.push(cleaned);
                }
            }
        }
        self.custom_extensions = seen;
        self
    }

    pub fn matches(&self, item: &IndexedItem) -> bool {
        match item.category {
            FileCategory::App => self.applications,
            FileCategory::Folder => self.folders,
            _ if self.search_all_files => true,
            category => {
                let preset = match category {
                    FileCategory::Document => self.documents,
                    FileCategory::Text => self.text,
                    FileCategory::Image => self.images,
                    FileCategory::Audio => self.audio,
                    FileCategory::Video => self.videos,
                    FileCategory::Archive => self.archives,
                    FileCategory::Other => false,
                    FileCategory::App | FileCategory::Folder => unreachable!(),
                };
                preset
                    || item.extension.as_deref().is_some_and(|ext| {
                        self.custom_extensions.iter().any(|custom| custom == ext)
                    })
            }
        }
    }
}

pub(super) fn classify_file(kind: ItemKind, extension: Option<&str>) -> FileCategory {
    match kind {
        ItemKind::App => return FileCategory::App,
        ItemKind::Folder => return FileCategory::Folder,
        ItemKind::File => {}
    }
    match extension {
        Some(
            "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "pages" | "numbers" | "key"
            | "odt" | "ods" | "odp" | "rtf" | "epub" | "csv",
        ) => FileCategory::Document,
        Some(
            "txt" | "md" | "markdown" | "json" | "yaml" | "yml" | "toml" | "xml" | "html" | "htm"
            | "css" | "scss" | "js" | "mjs" | "cjs" | "ts" | "tsx" | "jsx" | "py" | "rs" | "go"
            | "java" | "kt" | "c" | "cc" | "cpp" | "h" | "hpp" | "cs" | "swift" | "rb" | "php"
            | "sh" | "zsh" | "bash" | "ps1" | "bat" | "cmd" | "sql" | "log" | "ini" | "cfg"
            | "conf",
        ) => FileCategory::Text,
        Some(
            "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "heic" | "heif" | "bmp" | "tif"
            | "tiff" | "ico" | "icns" | "avif" | "psd" | "fig" | "raw" | "cr2" | "nef" | "dng",
        ) => FileCategory::Image,
        Some(
            "mp3" | "wav" | "flac" | "aac" | "m4a" | "ogg" | "opus" | "wma" | "aiff" | "aif"
            | "caf" | "amr",
        ) => FileCategory::Audio,
        Some(
            "mp4" | "mov" | "mkv" | "avi" | "webm" | "wmv" | "m4v" | "mpeg" | "mpg" | "3gp" | "flv",
        ) => FileCategory::Video,
        Some(
            "zip" | "tar" | "gz" | "tgz" | "7z" | "rar" | "bz2" | "xz" | "dmg" | "pkg" | "iso"
            | "msi",
        ) => FileCategory::Archive,
        _ => FileCategory::Other,
    }
}
