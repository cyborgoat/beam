export type SemanticColor =
  | "default"
  | "muted"
  | "blue"
  | "purple"
  | "green"
  | "amber"
  | "red";

export type PluginPermission =
  | "workspace:read"
  | "workspace:write"
  | "network"
  | "screen:capture"
  | "calendar:read"
  | "reminders"
  | "search:live"
  | "storage"
  | "files:pick"
  | "files:open"
  | "clipboard"
  | "open_url";

export interface PluginFieldSpec {
  group: string;
  key: string;
  label: string;
  type: "toggle" | "select" | "number" | "text";
  default: string;
  options?: string[];
  min?: number;
  max?: number;
}

export type CaptureAction = "display" | "area" | "gif-display" | "gif-area";
export interface CaptureSettings {
  /** Actions available on the native toolbar. */
  actions: CaptureAction[];
  /** Map the plugin's select labels to stable native values. */
  quality?: { preference: string; values: Record<string, "small" | "balanced" | "high"> };
  finish?: { preference: string; values: Record<string, "preview" | "copy" | "save"> };
  /** Keys of a numeric seconds preference and a pointer visibility toggle. */
  duration?: string;
  cursor?: string;
}

export interface PluginCommandSpec {
  /** Host-owned screen capture. Only an explicit launcher command may start it. */
  capture?: "bar" | CaptureAction;
  /** Open this panel directly in a detachable window, skipping the launcher view. */
  panelId?: string;
  id: string;
  name: string;
  subtitle?: string;
  label?: string;
  keywords?: string[];
  /** Single-command shortcut for plugins without an aliasGroup. */
  alias?: string;
  /** Set false to open without launcher text, including after a grouped shortcut. Defaults to true. */
  acceptsArgument?: boolean;
}

/** A static launcher example shown in the installed plugin's Overview. */
export interface SearchExampleSpec {
  preview?: { kind: "value" | "task" | "excerpt"; text: string };
  commandId: string;
  argument?: string;
  description: string;
}

/** A plugin search prefix. Omit command aliases when using a group. */
export interface AliasGroup {
  alias: string;
  /** Command IDs mapped to single-token synonyms, unique within the group. */
  subcommands: Record<string, string[]>;
}

export interface PluginPresentation {
  mode: "detachable";
  window: { layout: "tabs"; width: number; height: number; minWidth: number; minHeight: number };
  newTabCommand: string;
  openTabCommand: string;
}

export interface TabMetadata {
  /** Open an inline editor or document preview in the plugin window, creating it if necessary. */
  openInWindow?: boolean;
  /** A single detached chat panel owns its own sessions. Requires a stable documentId. */
  panel?: boolean;
  title: string;
  documentId?: string;
  /** Opt in to the workspace:read explorer. Use the token from workspace.list(). */
  workspace?: string;
  /** Default command argument for the tab bar's New Tab action. */
  newTabArgument?: string;
  /** Opaque argument for reopening a suspended tab through newTabCommand. Do not include document content. */
  resumeArgument?: string;
  /** A virtual leaf owned by this unsaved tab. Never used as a document ID. */
  sidebarDraft?: {
    sectionId: string;
    parentId?: string;
    /** Relative directory for the destination tooltip. */
    folder: string;
    /** Omit while untitled to use the host's numbered tab label. */
    filename?: string;
    untitledSuffix?: string;
  };
  dirty: boolean;
}

export interface PluginManifest {
  /** Former package identity for a verified catalog upgrade. */
  previousId?: string;
  /** Additional former IDs for installations that skipped an intermediate rename. */
  legacyIds?: string[];
  captureSettings?: CaptureSettings;
  workspace?: {extensions: string[]; multiple?: boolean; locationLabel?: string};
  widgets?: import("./widgets.js").WidgetSpec[];
  /** A command rendered inside the Settings tab, separate from launcher commands. */
  settingsView?: string;
  registeredCommands?: import("./search.js").RegisteredCommands;
  /** A separate worker command launched from plugin settings, outside launcher search. */
  settingsAction?: { commandId: string; label: string; description: string };
  /** Expose the internal MCP tool listener in a separate worker. */
  tools?: boolean;
  /** Opt in to a local, reviewed transfer between compatible storage providers. */
  transfer?: { format: string; direction: "source" | "destination"; key: string; description: string };
  presentation?: PluginPresentation;
  /** Command ID opened by an exact plugin name. Defaults to the only command, if there is one. */
  primaryCommand?: string;
  /** Other complete names for the plugin. These do not reserve shortcuts or take arguments. */
  alternateNames?: string[];
  aliasGroup?: AliasGroup;
  /** Additional multiword shortcuts by command ID, relative to aliasGroup.alias. */
  subcommandPaths?: Record<string, string[]>;
  showcase?: "showcase.json";
  searchExample?: SearchExampleSpec;
  apiVersion: 1;
  id: string;
  name: string;
  version: string;
  description?: string;
  icon?: string;
  iconFile?: "icon.webp";
  entry: string;
  permissions?: PluginPermission[];
  networkDomains?: string[];
  /** One exact POST URL from a text preference replaces domain access. Leave its default empty to require setup. */
  networkEndpointPreference?: string;
  /** Customize the host's connection settings. The summary must reference a text preference. */
  networkProfiles?: {
    label?: string;
    apiKeyLabel?: string;
    summaryPreference?: string;
    /** Fixed path appended to a base URL in Settings. The stored preference remains the full URL. */
    endpointSuffix?: string;
  };
  oauth?: { domain: string; authorizeUrl: string; tokenUrl: string; clientId: string; scopes: string[] };
  preferences?: PluginFieldSpec[];
  commands: PluginCommandSpec[];
}

export interface StoredFile {
  id: string;
  name: string;
  sizeBytes: number;
  createdAt: number;
}

export interface ActionItem {
  id: string;
  label: string;
  icon?: string;
  group?: number;
  /** Display hint only, e.g. Enter or Escape. Does not register a binding. */
  shortcut?: string[];
  /** Prefer SDK shortcuts (e.g. shortcuts.delete) for standard actions. */
  keybinding?: string;
  confirmation?: {
    title: string;
    description: string;
    confirmLabel: string;
  };
  style?: "default" | "destructive";
  payload?: unknown;
}

export interface FilterOption {
  value: string;
  label: string;
  color?: SemanticColor;
  icon?: string;
  count?: number;
  checked?: boolean;
}

export interface FilterGroup {
  title?: string;
  icon?: string;
  options: FilterOption[];
}

export interface ListFilter {
  id: string;
  label: string;
  value: string;
  icon?: string;
  searchable?: boolean;
  placeholder?: string;
  groups: FilterGroup[];
}

export interface ListHeader {
  title: string;
  subtitle?: string;
  secondaryTitle?: string;
  secondarySubtitle?: string;
}

export interface ListLeading {
  kind: "ring" | "check" | "icon";
  color?: SemanticColor;
  checked?: boolean;
  label?: string;
  icon?: string;
  actionId?: string;
  payload?: unknown;
}

export interface ListAccessory {
  text?: string;
  icon?: string;
  color?: SemanticColor;
  tooltip?: string;
}

/** Saved, tool-addressable identity only. Never supply draft values here. */
export type AiItem = { id: string; title: string; kind?: "folder" };
export interface ListItem {
  /** Extra context shown beside this row in batch confirmations. */
  batchNote?: string;
  id: string;
  title: string;
  subtitle?: string;
  meta?: string;
  metaColor?: SemanticColor;
  completed?: boolean;
  leading?: ListLeading;
  accessories?: ListAccessory[];
  openAction?: ActionItem;
  /** Optionally reveal the trailing button on hover, selection or focus. */
  trailingAction?: ActionItem & { showOnHover?: boolean };
  primaryAction?: ActionItem;
  actions?: ActionItem[];
}

export interface SectionDisclosure {
  expanded: boolean;
  toggleActionId: string;
  /** Optional inline action shown only while expanded. */
  action?: ActionItem;
}

export interface ListSection {
  id: string;
  title: string;
  subtitle?: string;
  disclosure?: SectionDisclosure;
  items: ListItem[];
}

export type ListControl = ViewControl | { kind: "filter"; filter: ListFilter };

/** Limit an action to selected rows with a particular completion state. */
export interface BatchAction extends ActionItem {
  completed?: boolean;
}

export interface ListView extends ViewLayout<ListControl> {
  /** Present row actions in an ellipsis menu in embedded Settings lists. */
  settingsRowMenu?: boolean;
  batchActions?: BatchAction[];
  headerActions?: ActionItem[];
  /** Receive selection_change even without a side preview. */
  trackSelection?: boolean;
  split?: boolean;
  preview?: { itemId: string; detail: DetailView };
  kind: "list";
  title?: string;
  badge?: { icon?: string; label: string };
  searchPlaceholder?: string;
  searchValue?: string;
  header?: ListHeader;
  filter?: ListFilter;
  sections: ListSection[];
  emptyState?: {
    icon?: string;
    title: string;
    description?: string;
    action?: ActionItem;
  };
  primaryAction?: ActionItem;
  actions?: ActionItem[];
}

export interface FormSelectOption {
  icon?: string;
  value: string;
  label: string;
  color?: SemanticColor;
}

export interface FormDatePreset {
  label: string;
  value: string;
}

export interface UrlAttachment {
  id: string;
  label: string;
  url: string;
}

interface DateField<Kind extends string> {
  kind: Kind;
  id: string;
  label: string;
  value: string;
  presets?: FormDatePreset[];
}

export interface ChecklistItem {
  id: string;
  title: string;
  completed: boolean;
}

/** Local calendar time. The host opens the owning plugin command with the item id. */
export interface Reminder {
  /** Anchor at the event, before subtracting the alert lead time. */
  repeat?: { frequency: "daily" | "weekly" | "monthly" | "yearly"; start: string; until?: string; except?: string[] };
  id: string;
  commandId: string;
  at: string; // YYYY-MM-DDTHH:mm
  title: string;
  subtitle?: string;
}

export interface GeneratorOptions {
  length: number;
  groups: ("Uppercase"|"Lowercase"|"Numbers"|"Symbols")[];
  excludeSimilar: boolean;
}
export interface SidebarAction {
  id: string;
  label: string;
  icon?: string;
  prompt?: string;
  promptValue?: string;
  /** Edit a row in place. File renames initially select the stem. */
  rename?: "file" | "folder";
  /** Let Beam rename an indexed document from the sidebar using this revision. */
  workspaceRevision?: string;
  /** Requires sidebarConfirmation. Only confirmation dispatches the action and its optional value. */
  confirmation?: ActionItem["confirmation"] & { value?: string };
  style?: "destructive";
  chooseTarget?: boolean;
}
export interface SidebarItem {
  id: string;
  title: string;
  icon?: string;
  badge?: string;
  documentId?: string;
  /** For a document leaf in a detached editor, click to preview and double-click to keep the tab. */
  previewTab?: boolean;
  actions?: SidebarAction[];
  draggable?: boolean;
  dropTarget?: boolean;
  /** A tree folder's exact path from workspace.list(). Used by workspaceFiles. */
  workspaceFolder?: string;
  children?: SidebarItem[];
}
/** Reuse the same immutable model when the sidebar has not changed. */
export interface Sidebar {
  id: string;
  title: string;
  /** Optional top-level choice for target menus. Its action value is an empty string. */
  rootLabel?: string;
  /** Beam lists attachments outside the plugin's extensions in this tree.
   * With workspace:write, acceptDrops allows external copies and internal attachment moves. */
  workspaceFiles?: {
    workspace: string;
    sectionId: string;
    acceptDrops?: boolean;
    trashAttachments?: boolean;
    renameAttachments?: boolean;
    moveFolders?: boolean;
    /** Document titles in this tree are filenames. Offer workspace-relative path copying. */
    copyRelativePath?: boolean;
    /** Opaque new-tab argument for a detail view hosting a private image preview. */
    imageTabArgument?: string;
  };
  selected?: string;
  /** Carry expansion state across changed row IDs. Null removes the old ID. */
  remappedIds?: Record<string, string | null>;
  search?: string;
  /** Show this header action as a clickable title with a chevron. */
  titleActionId?: string;
  actions?: SidebarAction[];
  sections: {id:string;kind:"tree"|"list"; title?:string; items:SidebarItem[]}[];
}
export type SidebarEvent =
  | {type:"sidebar_select"; itemId:string}
  | {type:"sidebar_expand"; itemId:string; expanded:boolean}
  | {type:"sidebar_search"; value:string}
  | {type:"sidebar_action"; actionId:string; itemId?:string; value?:string; confirmed?:true}
  | {type:"sidebar_drop"; itemId:string; targetId?:string};

export type FormField =
  | { kind: "checklist"; id: string; label: string; value: string; placeholder?: string }
  | { kind: "checkbox"; id: string; label: string; value: "true" | "false" }
  | { kind: "slider"; id: string; label: string; value: string; min: number; max: number; step?: number }
  | {
      /** Comma-separated tags. A final comma marks the last committed chip. */
      kind: "tags";
      id: string;
      label: string;
      value: string;
      placeholder?: string;
      autoFocus?: boolean;
      suggestions?: string[];
    }
  | { kind: "color"; id: string; label: string; value: string }
  | {
      kind: "text";
      /** Password input held locally until form_submit or explicit private draft suspension. Requires maskedFields. */
      masked?: boolean;
      /** Host-local generator for masked values. Requires a sensitive session. */
      generator?: GeneratorOptions | boolean;
      /** Opens an interactive screen sampler. Successful selection returns an action with a #RRGGBB payload. */
      pickColor?: ActionItem & { launchCommand?: string };
      /** Insert literal text at the caret or replace the selection in an unmasked input. */
      insertText?: { label: string; value: string };
      id: string;
      label: string;
      value: string;
      placeholder?: string;
      required?: boolean;
      maxLength?: number;
      autoFocus?: boolean;
      suggestions?: string[];
    }
  | {
      kind: "textarea";
      collapsed?: boolean;
      id: string;
      label: string;
      value: string;
      placeholder?: string;
      rows?: number;
      maxLength?: number;
    }
  | {
      kind: "select";
      id: string;
      label: string;
      value: string;
      options: FormSelectOption[];
      autoFocus?: boolean;
      allowUpload?: boolean;
      style?: "dropdown" | "segmented" | "icons" | "combobox" | "radio";
    }
  | DateField<"date">
  | DateField<"time">
  | DateField<"datetime">
  | {
      kind: "files";
      id: string;
      label: string;
      files: StoredFile[];
      addActionId: string;
      removeActionId: string;
      openActionId?: string;
      revealActionId?: string;
    }
  | {
      kind: "urls";
      id: string;
      label: string;
      urls: UrlAttachment[];
      placeholder?: string;
      addActionId: string;
      removeActionId: string;
      openActionId?: string;
    };

export type FormComposition =
  | { kind: "centered"; icon: string }
  | { kind: "grouped"; icon: string; titleField: string; toggle?: { field: string; icon: string };
      /** Sections of rows. Each row names one or two fields. */
      groups: string[][][] };

/** A document's current destination, including for a new, unsaved draft. */
export interface MarkdownImages {
  /** Opaque token from workspace.list(). */
  workspace: string;
  /** Workspace-relative directory containing the document. Empty at the root. */
  folder: string;
  /** Optional shared directory relative to the workspace root. Defaults to the document's own folder. */
  assetFolder?: string;
}

export interface FormView extends ViewLayout {
  composition?: FormComposition;
  editor?: boolean;
  /** Document uses a destination selector. Composer keeps extra form fields below the body. */
  layout?: "document" | "composer";
  /** Edit Markdown as rich text or source, with document metadata, counts and save status. */
  markdownDocument?: boolean;
  /** Enable local image rendering and user-initiated insertion in a Markdown document. */
  markdownImages?: MarkdownImages;
  dirty?: boolean;
  /** Ask to save before leaving a launcher form. On success navigate away from this form. */
  confirmLeave?: { cancelActionId?: string; parentDirty?: boolean };
  notice?: string;
  toolbar?: ActionItem[];
  kind: "form";
  title: string;
  badge?: { icon?: string; label: string };
  /** State beside the launcher form title, or a completion checkbox before a composer's text title. */
  statusBadge?: {
    label: string;
    icon?: string;
    color?: SemanticColor;
    checkbox?: { actionId: string; checked: boolean };
  };
  submitLabel: string;
  submitActionId: string;
  /** A labeled action and an optional icon action from actions, in the launcher footer. */
  footerActionIds?: [string, string?];
  fields: FormField[];
  /** Read-only values with an optional action on each row (formOutputs). */
  outputs?: { label: string; value: string; action?: ActionItem; highlighted?: boolean }[];
  errors?: Record<string, string>;
  actions?: ActionItem[];
}

export interface DetailMetadataItem {
  actions?: ActionItem[];
  monospace?: boolean;
  /** Allow selecting part of this record value, including in a sensitive session. */
  selectable?: boolean;
  label: string;
  value: string;
  color?: SemanticColor;
}

export interface DetailAttachment {
  id: string;
  kind: "file" | "url";
  name: string;
  meta?: string;
  openActionId: string;
  revealActionId?: string;
  removeActionId?: string;
}

export interface DetailView extends ViewLayout {
  composition?: { kind: "inspector" | "centered"; icon: string; actions?: ActionItem[]; footnote?: string };
  kind: "detail";
  title: string;
  subtitle?: string;
  badge?: { icon?: string; label: string };
  body?: string;
  bodyFormat?: "text" | "markdown" | "code";
  language?: string;
  lineNumbers?: boolean;
  metadata: DetailMetadataItem[];
  metadataStyle?: "inline";
  attachments?: DetailAttachment[];
  toolbar?: ActionItem[];
  primaryAction?: ActionItem;
  actions?: ActionItem[];
}

interface ChoiceControl<Kind extends string> {
  kind: Kind;
  id: string;
  label: string;
  value: string;
  options: FormSelectOption[];
}

export type ViewControl =
  | { kind: "action"; action: ActionItem; disabled?: boolean }
  | (ChoiceControl<"combobox"> & { style?: "sort" })
  | ChoiceControl<"tabs">
  | ChoiceControl<"segmented">;

export interface ViewStatus {
  kind: "loading" | "error" | "empty" | "progress";
  message: string;
  /** Fraction from zero to one for determinate progress. */
  progress?: number;
}

export interface ViewLayout<Control = ViewControl> {
  sidebar?: Sidebar;
  /** Inline only. End the session on hide or five minutes idle and expire clipboard copies. */
  sensitiveSession?: boolean;
  /** Opt in to a single live private window. Only open and draft views may resume for 60s. */
  privateSession?: "locked" | "open" | "draft";
  aiPlaceholder?: string;
  /** Supply on editors that support detaching, including their nested screens in a tab. */
  tab?: TabMetadata;
  controls?: Control[];
  /** Opt-in local editor recovery. Use a stable draft: key. Omit only when leaving the editor. */
  recovery?: { key: string; value: string };
  status?: ViewStatus;
  /** Stable identity for focus, selection and scroll restoration. */
  navigationKey?: string;
  /** Set true to handle pop in the worker. Omitted or false means a root screen. */
  canGoBack?: boolean;
  /** Automatic height limit in logical pixels, including header and footer. Enables vertical resizing. */
  preferredHeight?: number;
}

interface Workspace extends ViewLayout {
  title: string;
  badge?: { icon?: string; label: string };
  primaryAction?: ActionItem;
  actions?: ActionItem[];
}

export type RichContent = Pick<DetailView, "body" | "bodyFormat" | "language" | "lineNumbers">;

export type ChatActivity =
  | { kind: "thinking"; text: string; active: boolean }
  | { kind: "tool"; name: string; input: string; state: "pending" | "unavailable" | "success" | "error"; output?: string };

/** UTF-16 offsets in the user's original text. tool is the plugin-local MCP name. */
export type ChatMention = { start: number; end: number; pluginId: string; tool?: string; item?: AiItem };
export type ChatTextFile = { name: string; sizeBytes: number; text: string };
/** Prepared stills only. Both URLs are inline PNG or JPEG data, never remote resources. */
export type ChatImage = { name: string; dataUrl: string; thumbnail: string; width: number; height: number };
export type ChatContext = { mentions?: ChatMention[]; textFiles?: ChatTextFile[]; images?: ChatImage[] };

export interface ChatMessage extends RichContent {
  notice?: string;
  mentions?: ChatMention[];
  textFiles?: Omit<ChatTextFile, "text">[];
  images?: Omit<ChatImage, "dataUrl">[];
  id: string;
  role: "user" | "assistant" | "system";
  author?: string;
  activity?: ChatActivity[];
  /** Collapse activity under this summary below the response. */
  activityLabel?: string;
  /** Optional destination card shown separately from inline actions. */
  actions?: (ActionItem & { card?: { pluginId: string; title: string; subtitle: string } })[];
  attachments?: DetailAttachment[];
  sources?: { label: string; url: string }[];
}

/** Session actions receive the session id as the action event's itemId. */
export interface ChatSessions {
  activeId: string;
  items: {
    id: string;
    title: string;
    /** Unix milliseconds, or zero for an empty draft. */
    updatedAt: number;
    /** Reading a chat counts as activity without changing the last message timestamp. */
    lastActiveAt?: number;
    /** Optional per-conversation web search preference in Beam AI. */
    webSearch?: boolean;
    pinned?: boolean;
    state: "open" | "closed" | "archived";
    busy?: boolean;
  }[];
  select: ActionItem;
  close: ActionItem;
  /** Optional. Receives the new chat title as a string in the action payload. */
  rename?: ActionItem;
  archive: ActionItem;
  restore: ActionItem;
  delete: ActionItem;
}

/** Optional live operation for a busy chat. Counts are one-based. */
export type ChatProgressState = {
  phase: "history" | "files" | "continue" | "adjust" | "check" | "approval" | "pages" | "step" | "recover";
  startedAt: number;
  current?: number;
  total?: number;
};

export interface ChatView extends Workspace {
  operation?: ChatProgressState;
  branchDraft?: ChatContext & { text: string };
  retryId?: string;
  resumeTask?: boolean;
  /** Only the currently requested preview includes the file contents. */
  textPreview?: ChatTextFile;
  imagePreview?: ChatImage;
  remainingBytes?: number;
  remainingImageBytes?: number;
  /** Show a link to this plugin’s settings instead of the composer. */
  setupRequired?: boolean;
  sessions?: ChatSessions;
  kind: "chat";
  messages: ChatMessage[];
  placeholder?: string;
  stopAction?: ActionItem;
  attachAction?: ActionItem;
}

export interface TransformView extends Workspace {
  kind: "transform";
  value: string;
  placeholder?: string;
  result: RichContent;
  layout?: "stacked" | "split";
  /** Delay before transform_submit after an edit. Omit for manual submission. */
  debounceMs?: number;
  resultActions?: ActionItem[];
}

export interface GridItem extends ListItem {
  emoji?: string;
  imageFileId?: string;
  swatch?: string;
}
export interface GridView extends Workspace {
  compact?: boolean;
  kind: "grid";
  columns: number;
  sections: { id: string; title: string; items: GridItem[] }[];
  searchValue?: string;
  searchPlaceholder?: string;
}

export interface CalendarView extends Workspace {
  /** Group completed events in the selected date range below the dated rows. */
  completedSection?: { title: string; disclosure: SectionDisclosure };
  headerActions?: ActionItem[];
  batchActions?: BatchAction[];
  kind: "calendar";
  /** Group calendar rows by date, starting at the selected date. */
  agenda?: boolean;
  showCounts?: boolean;
  filter?: ListFilter;
  /** Local civil date, YYYY-MM-DD. */
  date: string;
  events: (ListItem & { date: string; time?: string; color?: SemanticColor })[];
}

export interface TableView extends Workspace {
  kind: "table";
  columns: { id: string; label: string; align?: "left" | "right"; width?: number }[];
  rows: (ListItem & { cells: Record<string, string | number>; trend?: number[] })[];
  pageSize?: number;
}

export type PluginView = ListView | FormView | DetailView | ChatView | TransformView | GridView | CalendarView | TableView;

export interface WorkspaceFolderChange {
  workspace: string;
  from: string;
  /** New relative folder path, or null after moving the subtree to Trash. */
  to: string | null;
}
export type PluginEvent =
  | SidebarEvent
  | { type: "panel_open"; snapshot?: string }
  | { type: "panel_close" }
  | { type: "tab_save" }
  /** The host discarded a recovery copy after confirmation. */
  | { type: "draft_discard"; key: string }
  | { type: "control_change"; controlId: string; value: string }
  | { type: "chat_submit"; sessionId?: string; value: string; context?: ChatContext }
  | { type: "transform_change"; value: string }
  | { type: "transform_submit"; value: string }
  | { type: "date_change"; value: string }
  | { type: "selection_change"; itemId: string }
  | { type: "workspace_change" }
  /** A reviewed tool write committed. Refresh saved data without replacing unsaved edits. */
  | { type: "agent_data_change"; affectedIds?: string[]; changeType?: "create" | "update" | "delete"; documents?: Record<string, string | null>; folder?: WorkspaceFolderChange }
  | { type: "search_change"; value: string }
  | { type: "filter_change"; filterId: string; value: string }
  | { type: "action"; actionId: string; itemId?: string; itemIds?: string[]; payload?: unknown; confirmed?: true }
  | { type: "form_change"; fieldId: string; value: string }
  | { type: "form_submit"; actionId: string; confirmed?: true; maskedValues?: Record<string, string> }
  | { type: "pop" }
  | { type: "preferences_change"; preferences: Record<string, string> };

export type HostToWorkerMessage =
  | {
      type: "mount";
      locale?: string;
      presentation?: "inline" | "tab" | "picker" | "settings";
      documentId?: string;
      openDocuments?: string[];
      snapshot?: string;
      capabilities?: string[];
      commandId: string;
      argument?: string | null;
      preferences: Record<string, string>;
    }
  | { type: "checkpoint"; id: number; exportState: boolean }
  | { type: "event"; event: PluginEvent; eventId: number }
  | { type: "http_chunk"; requestId: string; text: string }
  | { type: "rpc_result"; id: number; ok: true; value: unknown }
  | { type: "rpc_result"; id: number; ok: false; error: string };

import type { RpcMethod } from "./protocol.js";
export type { RpcMethod } from "./protocol.js";

export type WorkerToHostMessage =
  | { type: "checkpoint"; id: number; snapshot?: string; error?: string }
  | { type: "ready"; protocolVersion: 1; acknowledgesEvents: true }
  | { type: "render"; view: PluginView; reuseSidebar?: boolean; eventId?: number }
  | { type: "error"; message: string; eventId?: number }
  | { type: "rpc"; id: number; method: RpcMethod; params?: unknown };
