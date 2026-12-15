import type { CommandContext, PluginEvent } from "@beam/plugin-sdk";
import { createDraft, newId, normalizePriority, showsCompleted, type TodoDraft, type TodoItem, type TodoState } from "./model";
import { saveTodos } from "./storage";

async function saveChange(ctx: CommandContext, state: TodoState, todos: TodoItem[], message: string): Promise<TodoState> {
  await saveTodos(ctx, todos);
  await ctx.showToast(message);
  return { ...state, todos };
}

async function closeScreen(ctx: CommandContext, state: TodoState): Promise<TodoState> {
  if (state.screen === "form" && !state.startedInForm) {
    return { ...state, screen: state.detailId ? "detail" : "list", draft: null, initialDraft: null };
  }
  if (state.screen === "detail") return { ...state, screen: "list", detailId: null };
  await ctx.popToRoot();
  return state;
}

function changeDraft(draft: TodoDraft, fieldId: string, value: string): TodoDraft {
  const errors = { ...draft.errors };
  delete errors[fieldId];
  switch (fieldId) {
    case "title":
    case "notes":
    case "dueDate":
    case "list":
      return { ...draft, [fieldId]: value, errors };
    case "priority":
      return { ...draft, priority: normalizePriority(value), errors };
    default:
      return draft;
  }
}

async function submitDraft(ctx: CommandContext, state: TodoState): Promise<TodoState> {
  const { draft } = state;
  if (!draft) return state;
  const title = draft.title.trim();
  if (!title) {
    return { ...state, draft: { ...draft, errors: { ...draft.errors, title: "Enter a task title." } } };
  }

  const now = Date.now();
  const changes = {
    title,
    notes: draft.notes.trim(),
    priority: draft.priority,
    dueDate: draft.dueDate,
    list: draft.list.trim() || "Inbox",
    updatedAt: now,
  };
  const editing = draft.editingId !== null;
  if (editing && !state.todos.some((todo) => todo.id === draft.editingId)) return state;
  const todos = editing
    ? state.todos.map((todo) => todo.id === draft.editingId ? { ...todo, ...changes } : todo)
    : [{ ...changes, id: newId(), completed: false, completedAt: null, createdAt: now }, ...state.todos];
  const next = await saveChange(ctx, state, todos, editing ? "Task updated" : "Task added");
  const returnToDetail = editing && state.detailId === draft.editingId;
  return {
    ...next,
    screen: returnToDetail ? "detail" : "list",
    detailId: returnToDetail ? state.detailId : null,
    startedInForm: false,
    draft: null,
    initialDraft: null,
  };
}

function toggleCompleted(state: TodoState, ctx: CommandContext): TodoState {
  return { ...state, showCompleted: !showsCompleted(state, ctx) };
}

export async function handleTodoEvent(event: PluginEvent, state: TodoState, ctx: CommandContext): Promise<TodoState> {
  switch (event.type) {
    case "search_change":
      return { ...state, search: event.value };
    case "filter_change":
      return event.value === "toggle:completed" ? toggleCompleted(state, ctx) : { ...state, filter: event.value };
    case "pop":
      return closeScreen(ctx, state);
    case "form_change":
      if (!state.draft) return state;
      return {
        ...state,
        initialDraft: state.initialDraft ?? state.draft,
        draft: changeDraft(state.draft, event.fieldId, event.value),
      };
    case "form_submit":
      return submitDraft(ctx, state);
    case "action":
      break;
    default:
      return state;
  }

  switch (event.actionId) {
    case "todo.new":
      return { ...state, screen: "form", draft: createDraft(ctx.preferences, state.search.trim()) };
    case "todo.toggle_show_completed":
      return toggleCompleted(state, ctx);
    case "form.submit":
      return submitDraft(ctx, state);
    case "form.cancel":
      return closeScreen(ctx, state);
  }

  const payload = event.payload as { id?: string; priority?: string; dueDate?: string } | undefined;
  const targetId = payload?.id ?? event.itemId ?? state.detailId;
  const todo = state.todos.find((item) => item.id === targetId);
  if (!todo) return state;

  const updateTodo = (changes: Partial<Pick<TodoItem, "completed" | "completedAt" | "priority" | "dueDate">>, message: string) => {
    const todos = state.todos.map((item) => item.id === todo.id ? { ...item, ...changes, updatedAt: Date.now() } : item);
    return saveChange(ctx, state, todos, message);
  };

  switch (event.actionId) {
    case "todo.detail":
      return { ...state, screen: "detail", detailId: todo.id };
    case "todo.edit":
      return { ...state, screen: "form", draft: createDraft(ctx.preferences, "", todo) };
    case "todo.toggle": {
      const completed = !todo.completed;
      return updateTodo({ completed, completedAt: completed ? Date.now() : null },
        completed ? "Task completed" : "Task reopened");
    }
    case "todo.set_priority": {
      const priority = normalizePriority(payload?.priority);
      return updateTodo({ priority }, "Priority updated");
    }
    case "todo.set_due": {
      const dueDate = payload?.dueDate ?? "";
      return updateTodo({ dueDate }, dueDate ? "Due date updated" : "Due date cleared");
    }
    case "todo.copy":
      await ctx.copyText(todo.title);
      await ctx.showToast("Title copied");
      return state;
    case "todo.delete": {
      if (!event.confirmed) return state;
      const todos = state.todos.filter((item) => item.id !== todo.id);
      const next = await saveChange(ctx, state, todos, "Task deleted");
      return state.detailId === todo.id ? { ...next, screen: "list", detailId: null } : next;
    }
    default:
      return state;
  }
}
