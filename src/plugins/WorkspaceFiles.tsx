import { listen } from "@tauri-apps/api/event";
import { Image as ImageIcon, LoaderCircle, Paperclip, X } from "lucide-react";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Sidebar } from "@beam/plugin-sdk";
import { commands, type PluginBundle, type WorkspaceAttachment } from "../bindings";
import { label, t } from "../i18n";
import { fileBase64, hasImageExtension } from "../imageFiles";
import { errorMessage } from "../preferences-client";
import { mac } from "../shortcuts";
import { imageFile, sameImage } from "./editorTabs";
import { ImageTabs } from "./components/WorkspaceImage";
import { SidebarRow } from "./components/SidebarRow";
import { FilePreview } from "./components/FilePreview";

type TreeFile = { workspace: string; folder: string; file: WorkspaceAttachment };
export type Attachment = TreeFile & { image: boolean };
export type RenameSource = TreeFile & { documentId?: string };
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const failure = (error: unknown) => label(errorMessage(error));

// The sidebar gets host-rendered rows. Names, bytes, drops and click events for
// attachments never cross the worker boundary.
export function useWorkspaceFiles(files: Sidebar["workspaceFiles"], bundle: PluginBundle | undefined, visible: boolean) {
  const tabs = useContext(ImageTabs);
  const plugin = bundle?.permissions.includes("workspace:read") ? bundle.plugin_id : undefined;
  const session = bundle?.revision;
  const workspace = files?.workspace;
  const [entries, setEntries] = useState<Map<string, Attachment[]>>();
  const [preview, setPreview] = useState<{ name: string; width: number; height: number; dataUrl: string }>();
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const request = useRef(0);
  const writable = !!(workspace && plugin && bundle?.permissions.includes("workspace:write") && !progress);
  const canDrop = writable && !!files?.acceptDrops;
  const canTrash = writable && !!files?.trashAttachments;
  const canMoveFolder = writable && !!files?.moveFolders;
  const canRename = writable && !!files?.renameAttachments;
  const revealLabel = mac ? t("Reveal in Finder") : t("Reveal in File Explorer");

  useEffect(() => {
    if (!workspace || !plugin || session === undefined || !visible) return;
    let active = true;
    let latest = 0;
    let timer: number | undefined;
    const refresh = async () => {
      const id = ++latest;
      try {
        const listing = await commands.listWorkspaceAttachments(plugin, session, workspace);
        if (!active || id !== latest) return;
        const rows = new Map<string, Attachment[]>();
        for (const [folder, items] of Object.entries(listing)) {
          items.sort((a, b) => collator.compare(a.name, b.name));
          rows.set(folder, items.map(file => ({ workspace, folder, file, image: hasImageExtension(file.name) })));
        }
        setEntries(rows);
      } catch (e) {
        if (active && id === latest) {
          setEntries(undefined);
          setError(failure(e));
        }
      }
    };
    const stop = listen<string>("beam://workspace-changed", ({ payload }) => {
      if (!active || payload !== plugin) return;
      clearTimeout(timer);
      timer = window.setTimeout(refresh, 120);
    });
    void stop.then(() => { if (active) void refresh(); }, e => { if (active) setError(failure(e)); });
    return () => {
      active = false;
      clearTimeout(timer);
      void stop.then(off => off(), () => {});
      request.current++;
      setEntries(undefined);
      setPreview(undefined);
    };
  }, [plugin, session, workspace, visible]);

  async function copy(transfer: DataTransfer, folder: string) {
    if (!canDrop || !workspace || !plugin || session === undefined) return;
    // The drag data store is only readable synchronously in the drop event.
    const inputs = Array.from(transfer.files);
    const directories = new Set(Array.from(transfer.items)
      .filter(item => item.kind === "file" && item.webkitGetAsEntry?.()?.isDirectory)
      .map(item => item.getAsFile()?.name));
    const errors: string[] = [];
    if (!inputs.length) errors.push(t("Drop individual files. Folders are unsupported."));
    setError("");
    for (const [index, file] of inputs.entries()) {
      setProgress(t("Copying {0} of {1}…", index + 1, inputs.length));
      try {
        if (directories.has(file.name)) throw Error(t("Drop individual files. Folders are unsupported."));
        if (file.size > 8 * 1024 * 1024) throw Error(t("Files must be 8 MiB or smaller."));
        const data = await fileBase64(file);
        await commands.importWorkspaceFile(plugin, session, { workspace, folder }, file.name, data);
      } catch (e) {
        errors.push(file.name + " — " + failure(e));
      }
    }
    setProgress("");
    setError(errors.join("\n"));
  }

  function at(node: EventTarget | null): Attachment | undefined {
    if (!workspace || !(node instanceof Element)) return;
    const row = node.closest<HTMLElement>("[data-attachment]")?.dataset;
    if (row?.folder === undefined) return;
    return entries?.get(row.folder)?.find(entry => entry.file.name === row.attachment);
  }

  async function moveFolder(folder: string, parent: string) {
    if (!canMoveFolder || !workspace || !plugin || session === undefined) return;
    setError("");
    setProgress(t("Moving {0}…", folder));
    try {
      return await commands.moveWorkspaceFolder(plugin, session, { workspace, folder }, parent);
    } catch (e) {
      setError(folder + " — " + failure(e));
    } finally {
      setProgress("");
    }
  }

  async function change(source: Attachment, folder: string | null) {
    if (!(folder === null ? canTrash : canDrop) || !workspace || !plugin || session === undefined ||
        source.workspace !== workspace || source.folder === folder) return;
    setError("");
    setProgress(t(folder === null ? "Moving {0} to Trash…" : "Moving {0}…", source.file.name));
    const location = { workspace, folder: source.folder };
    try {
      if (folder === null) await commands.trashWorkspaceAttachment(plugin, session, location, source.file);
      else await commands.moveWorkspaceAttachment(plugin, session, location, source.file, folder);
      if (source.image) tabs?.changed(imageFile(workspace, source.folder, source.file.name),
        folder === null ? undefined : imageFile(workspace, folder, source.file.name));
    } catch (e) {
      setError(source.file.name + " — " + failure(e));
    } finally {
      setProgress("");
    }
  }

  async function rename({ folder, file, documentId, workspace: origin }: RenameSource, name: string) {
    if (!(documentId ? writable : canRename) || !workspace || origin !== workspace || !plugin || session === undefined)
      throw Error(t("The attachment changed. Select it again."));
    await commands.renameWorkspaceFile(plugin, session, { workspace, folder }, file, documentId ?? null, name);
    tabs?.changed(imageFile(workspace, folder, file.name), imageFile(workspace, folder, name));
  }

  async function reveal({ folder, file, workspace: origin }: Attachment) {
    if (!workspace || origin !== workspace || !plugin || session === undefined) return;
    try {
      await commands.revealWorkspaceAttachment(plugin, session, { workspace, folder }, file.name, false);
    } catch (e) { setError(failure(e)); }
  }

  async function copyPath(path: string) {
    setError("");
    try { await navigator.clipboard.writeText(path); }
    catch (e) { setError(failure(e)); }
  }

  async function showImage(folder: string, name: string, preview = true) {
    if (!workspace || !plugin || session === undefined) return;
    if (tabs) return tabs.open(imageFile(workspace, folder, name), preview);
    const id = ++request.current;
    try {
      const dataUrl = await commands.previewMarkdownImage(plugin, session, { workspace, folder }, encodeURIComponent(name));
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      if (id === request.current) setPreview({ name, width: image.naturalWidth, height: image.naturalHeight, dataUrl });
    } catch (e) { if (id === request.current) setError(failure(e)); }
  }

  function rows(folder: string, level: number, editor?: (attachment: Attachment) => ReactNode) {
    if (!workspace) return;
    return entries?.get(folder)?.map(attachment => {
      const { file: { name }, image } = attachment;
      const Icon = image ? ImageIcon : Paperclip;
      return <SidebarRow key={name} level={level} icon={<Icon size={15}/>} label={name} editor={editor?.(attachment)}
        draggable={canDrop}
        aria-current={image && tabs?.active && sameImage(tabs.active, imageFile(workspace, folder, name)) || undefined}
        data-attachment={name} data-folder={folder} title={folder ? folder + "/" + name : name}
        aria-label={image ? t("Preview ") + name : revealLabel + " · " + name}
        onClick={event => image ? void showImage(folder, name, event.detail === 1) : void reveal(attachment)} />;
    });
  }

  return {
    rows, at, copy, copyPath, imageTabs: !!tabs, canMoveFolder, moveFolder, canDrop, canTrash, canRename, rename, reveal, revealLabel, showImage,
    move: (source: Attachment, folder: string) => change(source, folder),
    trash: (source: Attachment) => change(source, null),
    dialog: preview && <FilePreview file={preview} close={() => setPreview(undefined)} />,
    notice: progress ? <div role="status" className="plugin-sidebar-status">
      <LoaderCircle size={14} className="spin"/>{progress}
    </div> : error && <div role="alert" className="plugin-sidebar-status ext-field-error">
      <span>{error}</span>
      <button type="button" className="icon-button" aria-label={t("Dismiss")} onClick={() => setError("")}><X size={14}/></button>
    </div>,
  };
}
