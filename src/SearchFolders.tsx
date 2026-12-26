import { t } from "./i18n.ts";
import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import { AppWindow, ChevronDown, Folder, FolderOpen, FolderPlus, Pencil, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { commands, type MediaFolders_Serialize, type IndexStatus } from "./bindings";
import { coveringFolder, displayPath, folderName, type searchFolderRows } from "./displayPath";
import { errorMessage, mac } from "./preferences-client";
import { Button, ConfirmDialog, Input, MenuItem, OverflowMenu } from "./ui/controls";

const media = [
  { key: "pictures", filter: "images", get type() { return t("Images"); } },
  { key: "music", filter: "audio", get type() { return t("Audio"); } },
  { key: "videos", filter: "videos", get type() { return t("Videos"); } },
] as const;

type Editor = { previous: string | null; path: string; apps: boolean };
type Props = {
  index: IndexStatus;
  folders: ReturnType<typeof searchFolderRows>;
  busy: boolean;
  update: (operation: () => Promise<IndexStatus>, onError?: (error: string) => void) => Promise<boolean>;
  showTypes: () => void;
};

export function SearchFolders({ index, folders, busy, update, showTypes }: Props) {
  const { roots, filters } = index;
  const [locations, setLocations] = useState<MediaFolders_Serialize>();
  const [editor, setEditor] = useState<Editor>();
  const [reset, setReset] = useState(false);
  const [error, setError] = useState("");
  const [picking, setPicking] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const resetButton = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const disabled = busy || picking;

  useEffect(() => {
    let active = true;
    commands.mediaFolders().then(value => {
      if (active) setLocations(value);
    }).catch(reason => { if (active) setError(errorMessage(reason)); });
    return () => { active = false; };
  }, []);

  function disabledMedia(path: string) {
    if (filters.search_all_files) return;
    return media.find(({ key, filter }) => {
      const directory = locations?.[key];
      return directory && !filters[filter] && coveringFolder([directory], path);
    })?.type;
  }

  function start(button: HTMLButtonElement | null, previous: string | null, apps = false) {
    trigger.current = button;
    setError("");
    setEditor({ previous, apps, path: previous ? displayPath(previous) : "" });
  }

  async function browse(initialPath: string | null) {
    setPicking(true);
    setError("");
    try {
      const selected = await commands.chooseFolder(initialPath);
      if (selected && editor) setEditor({ ...editor, path: displayPath(selected) });
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setPicking(false);
    }
  }

  async function save() {
    if (!editor || disabled) return;
    setError("");
    if (await update(() => editor.apps
      ? commands.editApplicationFolder(editor.previous, editor.path)
      : commands.saveSearchFolder(editor.previous, editor.path), setError)) {
      setEditor(undefined);
    } else {
      input.current?.focus();
    }
  }

  return <section className="search-folders" aria-labelledby="search-folders-title">
    <div className="scope-section-header">
      <h2 className="preferences-section-label" id="search-folders-title">{t("Search Folders")}</h2>
      <div className="scope-section-actions">
        <button ref={resetButton} className="toolbar-button" disabled={disabled}
          onClick={() => { setError(""); setReset(true); }}>
          <RotateCcw size={13} aria-hidden /> {t("Reset to Defaults")} </button>
        {mac ? <button ref={addButton} className="primary-button" disabled={disabled} onClick={event => start(event.currentTarget, null)}>
          <FolderPlus size={14} aria-hidden /> {t("Add Folder")} </button> : (
          <Menu.Root>
            <Menu.Trigger ref={addButton} className="primary-button" disabled={disabled}>
              <FolderPlus size={14} aria-hidden /> {t("Add Folder")} <ChevronDown size={13} aria-hidden />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner className="manager-positioner" sideOffset={4} align="end">
                <Menu.Popup className="manager-menu">
                  <MenuItem onClick={() => start(addButton.current, null)}><Folder size={14} />{t("Add Folder")}</MenuItem>
                  <MenuItem onClick={() => start(addButton.current, null, true)}><AppWindow size={14} />{t("Add Application Folder")}</MenuItem>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        )}
      </div>
    </div>

    {folders.length ? <ul className="preference-card folder-list" aria-label={t("Search folders")}>
      {folders.map(({ path, editable, applications, customPath }) => {
        const parent = editable && coveringFolder(roots.filter(other => other !== path), path);
        const type = editable && disabledMedia(path);
        const full = displayPath(path);
        const name = folderName(full);
        const prefix = full.slice(0, full.lastIndexOf(name));
        const Icon = applications || customPath ? AppWindow : Folder;
        return <li key={path}>
          <Icon className="folder-icon" size={15} aria-hidden />
          <span className="folder-path" title={full}>
            <span className="folder-parent" dir="rtl"><bdi dir="ltr">{prefix}</bdi></span>
            <strong dir="auto">{name}</strong>
          </span>
          {parent && <span className="folder-tag" title={t("Also included through ") + displayPath(parent)}>{t("Nested")}</span>}
          {type && <button className="text-button folder-type" title={t("Enable {0} in Result Types", type)}
            onClick={showTypes}>{type} {t("off")}</button>}
          {applications && <span className="folder-tag" title={t("Managed by Applications in Result Types")}>{t("Apps · Automatic")}</span>}
          {customPath && (filters.applications
            ? <span className="folder-tag">{t("Apps")}</span>
            : <button className="text-button folder-type" onClick={showTypes}>{t("Apps off")}</button>)}
          {editable && customPath ? (
            <OverflowMenu label={t("Manage ") + path} disabled={disabled}>
              <MenuItem onClick={() => start(null, path)}>{t("Edit Folder")}</MenuItem>
              <MenuItem onClick={() => start(null, customPath, true)}>{t("Edit Application Folder")}</MenuItem>
              <MenuItem onClick={() => void update(() => commands.removeFolder(path))}>{t("Remove from file search")}</MenuItem>
              <MenuItem onClick={() => void update(() => commands.editApplicationFolder(customPath, null))}>{t("Remove from app search")}</MenuItem>
            </OverflowMenu>
          ) : (editable || customPath) && <div className="folder-actions">
            <button className="icon-button" disabled={disabled} aria-label={t("Edit ") + path} title={t("Edit path")}
              onClick={event => start(event.currentTarget, path, !!customPath)}><Pencil size={13} aria-hidden /></button>
            <button className="icon-button" disabled={disabled} aria-label={t("Remove ") + path} title={t("Remove from search")}
              onClick={() => void update(() => customPath ? commands.editApplicationFolder(customPath, null) : commands.removeFolder(path))}><X size={15} aria-hidden /></button>
          </div>}
        </li>;
      })}
    </ul> : <div className="preference-card folders-empty">
      <FolderOpen size={20} aria-hidden />
      <p>{t("No search folders. Add a folder or restore the defaults to search files.")}</p>
    </div>}

    {error && !editor && !reset && <p className="preferences-error" role="alert">{error}</p>}

    {editor && <Dialog.Root open onOpenChange={open => {
      if (!open && !disabled) { setEditor(undefined); setError(""); }
    }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="ui-dialog-overlay" />
        <Dialog.Popup className="ui-dialog folder-editor" initialFocus={input} aria-busy={disabled}
          finalFocus={() => trigger.current?.isConnected ? trigger.current : addButton.current}>
          <Dialog.Title data-slot="alert-dialog-title">
            {editor.apps ? (editor.previous ? t("Edit Application Folder") : t("Add Application Folder"))
              : (editor.previous ? t("Edit Folder") : t("Add Folder"))}
          </Dialog.Title>
          <Dialog.Description data-slot="alert-dialog-description">
            {editor.apps ? t("Beam looks for applications and shortcuts up to five levels deep. Other files stay out of app search.")
              : t("Beam searches this folder and its subfolders. Changing a path leaves your files in place.")} </Dialog.Description>
          <form onSubmit={event => { event.preventDefault(); void save(); }}>
            <label htmlFor="folder-path">{t("Folder path")}</label>
            <div className="folder-path-field">
              <Input ref={input} id="folder-path" dir="ltr" value={editor.path} disabled={disabled}
                placeholder={editor.apps ? "D:\\Apps" : mac ? "~/Projects" : "%APPDATA%\\MyApp\\Downloads"}
                aria-invalid={!!error} aria-describedby={error ? "folder-error" : undefined}
                autoComplete="off" autoCapitalize="off" spellCheck={false}
                onChange={event => { setEditor({ ...editor, path: event.target.value }); setError(""); }} />
              <Button type="button" disabled={disabled} onClick={() => void browse(editor.path || null)}>{t("Browse…")}</Button>
            </div>
            {!mac && !editor.apps && <div className="folder-advice">
              <button type="button" className="text-button" disabled={disabled}
                onClick={() => void browse("%APPDATA%")}>{t("Browse Roaming")}</button> {t("to choose an app’s downloads folder.")} </div>}
            {error && <p className="preferences-error" id="folder-error" role="alert">{error}</p>}
            <div className="ui-dialog-footer">
              <Dialog.Close render={<Button type="button" disabled={disabled} />}>{t("Cancel")}</Dialog.Close>
              <button className="primary-button" type="submit" disabled={disabled}>{t("Save")}</button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>}

    {reset && <ConfirmDialog title={t("Reset search folders?")} description={index.custom_application_roots.length
      ? t("Restore default search folders and remove custom application folders from search? Your files and result types will stay unchanged.")
      : t("Replace your search folders with Desktop, Documents, Downloads, Pictures, Music and {0} where available. Your files and result types will stay unchanged.", mac ? "Movies" : "Videos")}
      returnFocus={resetButton} confirmLabel={t("Reset to Defaults")} busy={busy} error={error}
      onCancel={() => { setReset(false); setError(""); }}
      onConfirm={async () => { setError(""); if (await update(commands.resetSearchScope, setError)) setReset(false); }} />}
  </section>;
}
