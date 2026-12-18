import { Dialog } from "@base-ui/react/dialog";
import { AppWindow, Folder, FolderOpen, FolderPlus, Pencil, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { commands, type MediaFolders_Serialize, type IndexStatus } from "./bindings";
import { coveringFolder, displayPath, folderName, type searchFolderRows } from "./displayPath";
import { errorMessage, mac } from "./preferences-client";
import { Button, ConfirmDialog, Input } from "./ui/controls";

const media = [
  { key: "pictures", filter: "images", type: "Images" },
  { key: "music", filter: "audio", type: "Audio" },
  { key: "videos", filter: "videos", type: "Videos" },
] as const;

type Editor = { previous: string | null; path: string };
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

  function start(button: HTMLButtonElement, previous: string | null) {
    trigger.current = button;
    setError("");
    setEditor({ previous, path: previous ? displayPath(previous) : "" });
  }

  async function browse(initialPath: string | null) {
    setPicking(true);
    setError("");
    try {
      const selected = await commands.chooseFolder(initialPath);
      if (selected) setEditor({ previous: editor?.previous ?? null, path: displayPath(selected) });
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setPicking(false);
    }
  }

  async function save() {
    if (!editor || disabled) return;
    setError("");
    if (await update(() => commands.saveSearchFolder(editor.previous, editor.path), setError)) {
      setEditor(undefined);
    } else {
      input.current?.focus();
    }
  }

  return <section className="search-folders" aria-labelledby="search-folders-title">
    <div className="scope-section-header">
      <h2 className="preferences-section-label" id="search-folders-title">Search Folders</h2>
      <div className="scope-section-actions">
        <button ref={resetButton} className="toolbar-button" disabled={disabled}
          onClick={() => { setError(""); setReset(true); }}>
          <RotateCcw size={13} aria-hidden /> Reset to Defaults
        </button>
        <button ref={addButton} className="primary-button" disabled={disabled} onClick={event => start(event.currentTarget, null)}>
          <FolderPlus size={14} aria-hidden /> Add Folder
        </button>
      </div>
    </div>

    {folders.length ? <ul className="preference-card folder-list" aria-label="Search folders">
      {folders.map(({ path, editable, applications }) => {
        const parent = editable && coveringFolder(roots.filter(other => other !== path), path);
        const type = editable && disabledMedia(path);
        const full = displayPath(path);
        const name = folderName(full);
        const prefix = full.slice(0, full.lastIndexOf(name));
        const Icon = applications ? AppWindow : Folder;
        return <li key={path}>
          <Icon className="folder-icon" size={15} aria-hidden />
          <span className="folder-path" title={full}>
            <span className="folder-parent" dir="rtl"><bdi dir="ltr">{prefix}</bdi></span>
            <strong dir="auto">{name}</strong>
          </span>
          {parent && <span className="folder-tag" title={"Also included through " + displayPath(parent)}>Nested</span>}
          {type && <button className="text-button folder-type" title={"Enable " + type + " in Result Types"}
            onClick={showTypes}>{type} off</button>}
          {applications && <span className="folder-tag" title="Managed by Applications in Result Types">Apps · Automatic</span>}
          {editable && <div className="folder-actions">
            <button className="icon-button" disabled={disabled} aria-label={"Edit " + path} title="Edit path"
              onClick={event => start(event.currentTarget, path)}><Pencil size={13} aria-hidden /></button>
            <button className="icon-button" disabled={disabled} aria-label={"Remove " + path} title="Remove from search"
              onClick={() => void update(() => commands.removeFolder(path))}><X size={15} aria-hidden /></button>
          </div>}
        </li>;
      })}
    </ul> : <div className="preference-card folders-empty">
      <FolderOpen size={20} aria-hidden />
      <p>No search folders. Add a folder or restore the defaults to search files.</p>
    </div>}

    {error && !editor && !reset && <p className="preferences-error" role="alert">{error}</p>}

    {editor && <Dialog.Root open onOpenChange={open => {
      if (!open && !disabled) { setEditor(undefined); setError(""); }
    }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="ui-dialog-overlay" />
        <Dialog.Popup className="ui-dialog folder-editor" initialFocus={input} aria-busy={disabled}
          finalFocus={() => trigger.current?.isConnected ? trigger.current : addButton.current}>
          <Dialog.Title data-slot="alert-dialog-title">{editor.previous ? "Edit Folder" : "Add Folder"}</Dialog.Title>
          <Dialog.Description data-slot="alert-dialog-description">
            Beam searches this folder and its subfolders. Changing a path leaves your files in place.
          </Dialog.Description>
          <form onSubmit={event => { event.preventDefault(); void save(); }}>
            <label htmlFor="folder-path">Folder path</label>
            <div className="folder-path-field">
              <Input ref={input} id="folder-path" dir="ltr" value={editor.path} disabled={disabled}
                placeholder={mac ? "~/Projects" : "%APPDATA%\\MyApp\\Downloads"}
                aria-invalid={!!error} aria-describedby={error ? "folder-error" : undefined}
                autoComplete="off" autoCapitalize="off" spellCheck={false}
                onChange={event => { setEditor({ ...editor, path: event.target.value }); setError(""); }} />
              <Button type="button" disabled={disabled} onClick={() => void browse(editor.path || null)}>Browse…</Button>
            </div>
            {!mac && <div className="folder-advice">
              <button type="button" className="text-button" disabled={disabled}
                onClick={() => void browse("%APPDATA%")}>Browse Roaming</button> to choose an app’s downloads folder.
            </div>}
            {error && <p className="preferences-error" id="folder-error" role="alert">{error}</p>}
            <div className="ui-dialog-footer">
              <Dialog.Close render={<Button type="button" disabled={disabled} />}>Cancel</Dialog.Close>
              <button className="primary-button" type="submit" disabled={disabled}>Save</button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>}

    {reset && <ConfirmDialog title="Reset search folders?" description={`Replace your search folders with Desktop, Documents, Downloads, Pictures, Music and ${mac ? "Movies" : "Videos"} where available. Your files and result types will stay unchanged.`}
      returnFocus={resetButton} confirmLabel="Reset to Defaults" busy={busy} error={error}
      onCancel={() => { setReset(false); setError(""); }}
      onConfirm={async () => { setError(""); if (await update(commands.resetSearchScope, setError)) setReset(false); }} />}
  </section>;
}
