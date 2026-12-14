import type { CommandContext } from "@beam/plugin-sdk";
import type { TodoItem } from "./model";

const STORAGE_KEY = "todos:v1";

function normalizeTodo(item: unknown): TodoItem | null {
  if (!item || typeof item !== "object") return null;
  const raw = item as Record<string, unknown>;
  if (typeof raw.id !== "string" || typeof raw.title !== "string") return null;
  return {
    id: raw.id,
    title: raw.title,
    notes: typeof raw.notes === "string" ? raw.notes : "",
    priority:
      raw.priority === "high" || raw.priority === "medium" || raw.priority === "low"
        ? raw.priority
        : "none",
    dueDate: typeof raw.dueDate === "string" ? raw.dueDate : "",
    list: typeof raw.list === "string" && raw.list.trim() ? raw.list : "Inbox",
    completed: Boolean(raw.completed),
    completedAt: typeof raw.completedAt === "number" ? raw.completedAt : null,
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : Date.now(),
    updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : Date.now(),
  };
}

export async function loadTodos(ctx: CommandContext): Promise<TodoItem[]> {
  const raw = await ctx.storage.get(STORAGE_KEY);
  if (raw === null) return [];
  let saved: unknown;
  try {
    saved = JSON.parse(raw);
  } catch {
    throw new Error("Saved tasks could not be read.");
  }
  if (!Array.isArray(saved)) throw new Error("Saved tasks could not be read.");
  const todos = saved.map(normalizeTodo);
  if (todos.some((item) => item === null)) throw new Error("One or more saved tasks could not be read.");
  return todos.filter((item): item is TodoItem => item !== null);
}

export async function saveTodos(ctx: CommandContext, todos: TodoItem[]): Promise<void> {
  await ctx.storage.setJson(STORAGE_KEY, todos);
}
