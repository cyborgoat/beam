import type { RenderContext, SemanticColor } from "@beam/plugin-sdk";

export type Priority = "none" | "low" | "medium" | "high";

export interface TodoItem {
  id: string;
  title: string;
  notes: string;
  priority: Priority;
  dueDate: string; // YYYY-MM-DD or ""
  list: string;
  completed: boolean;
  completedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface TodoDraft {
  editingId: string | null;
  title: string;
  notes: string;
  priority: Priority;
  dueDate: string;
  list: string;
  errors: Record<string, string>;
}

export interface TodoState {
  todos: TodoItem[];
  screen: "list" | "form" | "detail";
  startedInForm: boolean;
  search: string;
  filter: string; // "all" | "list:<name>" | "priority:<p>"
  showCompleted: boolean | null;
  detailId: string | null;
  draft: TodoDraft | null;
  initialDraft?: TodoDraft | null;
}

export function showsCompleted(state: TodoState, ctx: RenderContext): boolean {
  return state.showCompleted ?? ctx.preferences.show_completed !== "false";
}

export const DEFAULT_LISTS = ["Inbox", "Work", "Personal"] as const;

export const PRIORITY_ORDER: Record<Priority, number> = {
  high: 0,
  medium: 1,
  low: 2,
  none: 3,
};

export const PRIORITY_LABEL: Record<Priority, string> = {
  none: "None",
  low: "Low",
  medium: "Medium",
  high: "High",
};

export const PRIORITY_COLOR: Record<Priority, SemanticColor> = {
  high: "red",
  medium: "amber",
  low: "blue",
  none: "muted",
};

const LIST_COLORS: SemanticColor[] = ["blue", "purple", "green", "amber"];

export function listColor(name: string): SemanticColor {
  if (name === "Inbox") return "blue";
  if (name === "Work") return "purple";
  if (name === "Personal") return "green";
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return LIST_COLORS[Math.abs(hash) % LIST_COLORS.length];
}

export function normalizePriority(raw?: string): Priority {
  const lower = (raw ?? "").trim().toLowerCase();
  if (lower === "high" || lower === "medium" || lower === "low") return lower;
  return "none";
}

export function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function todayIso(): string {
  return toIsoDate(new Date());
}

export function addDaysIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return toIsoDate(d);
}

export function parseIsoDate(iso: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function formatShortDate(iso: string): string {
  if (!iso) return "";
  const today = todayIso();
  if (iso === today) return "Today";
  if (iso === addDaysIso(1)) return "Tomorrow";
  if (iso === addDaysIso(-1)) return "Yesterday";
  const parsed = parseIsoDate(iso);
  if (!parsed) return iso;
  const now = new Date();
  const dayDiff = Math.round(
    (parsed.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
      86_400_000,
  );
  if (dayDiff > 1 && dayDiff < 7) {
    return `${WEEKDAYS[parsed.getDay()]} ${parsed.getDate()}`;
  }
  if (parsed.getFullYear() === now.getFullYear()) {
    return `${parsed.getDate()} ${MONTHS[parsed.getMonth()]}`;
  }
  return `${parsed.getDate()} ${MONTHS[parsed.getMonth()]} ${parsed.getFullYear()}`;
}

export function formatTodayLabel(): string {
  const now = new Date();
  return `${now.getDate()} ${MONTHS[now.getMonth()]}`;
}

export function greetingTitle(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good Morning!";
  if (hour < 18) return "Good Afternoon!";
  return "Good Evening!";
}

export type DateBucket =
  | "overdue"
  | "today"
  | "tomorrow"
  | "this_week"
  | "upcoming"
  | "no_date"
  | "completed";

export function bucketForTodo(todo: TodoItem): DateBucket {
  if (todo.completed) return "completed";
  if (!todo.dueDate) return "no_date";
  const today = todayIso();
  if (todo.dueDate < today) return "overdue";
  if (todo.dueDate === today) return "today";
  if (todo.dueDate === addDaysIso(1)) return "tomorrow";
  if (todo.dueDate <= addDaysIso(7)) return "this_week";
  return "upcoming";
}

export function compareTodos(a: TodoItem, b: TodoItem): number {
  if (a.completed !== b.completed) return a.completed ? 1 : -1;
  if (a.completed && b.completed) {
    return (b.completedAt ?? b.updatedAt) - (a.completedAt ?? a.updatedAt);
  }
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate.localeCompare(b.dueDate);
  }
  const priorityDiff = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
  if (priorityDiff !== 0) return priorityDiff;
  return b.createdAt - a.createdAt;
}

export function availableLists(todos: TodoItem[], defaultList: string): string[] {
  const set = new Set<string>(DEFAULT_LISTS);
  const trimmed = defaultList.trim();
  if (trimmed) set.add(trimmed);
  for (const todo of todos) {
    if (todo.list.trim()) set.add(todo.list.trim());
  }
  return Array.from(set);
}

export function createDraft(
  preferences: Record<string, string>,
  initialTitle = "",
  existing?: TodoItem,
): TodoDraft {
  if (existing) {
    return {
      editingId: existing.id,
      title: existing.title,
      notes: existing.notes,
      priority: existing.priority,
      dueDate: existing.dueDate,
      list: existing.list,
      errors: {},
    };
  }
  return {
    editingId: null,
    title: initialTitle,
    notes: "",
    priority: normalizePriority(preferences.default_priority),
    dueDate: preferences.default_due === "Today" ? todayIso()
      : preferences.default_due === "Tomorrow" ? addDaysIso(1)
      : preferences.default_due === "In a week" ? addDaysIso(7) : "",
    list: preferences.default_list?.trim() || "Inbox",
    errors: {},
  };
}
