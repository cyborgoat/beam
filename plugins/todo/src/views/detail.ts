import type { DetailView } from "@beam/plugin-sdk";
import {
  formatShortDate,
  listColor,
  PRIORITY_COLOR,
  PRIORITY_LABEL,
  type TodoItem,
} from "../model";

import { addTaskAction, taskActions } from "../actions";

export function renderDetailView(todo: TodoItem): DetailView {
  const { primaryAction, actions } = taskActions(todo, "edit");

  return {
    kind: "detail",
    title: todo.title,
    subtitle: todo.completed ? "Completed task" : "Open task",
    badge: { icon: "check-square", label: "Task Details" },
    body: todo.notes || "No notes added.",
    metadata: [
      {
        label: "Status",
        value: todo.completed ? "Completed" : "Open",
        color: todo.completed ? "green" : "blue",
      },
      {
        label: "Priority",
        value: PRIORITY_LABEL[todo.priority],
        color: PRIORITY_COLOR[todo.priority],
      },
      {
        label: "Due Date",
        value: todo.dueDate ? `${formatShortDate(todo.dueDate)} (${todo.dueDate})` : "No due date",
      },
      {
        label: "List",
        value: todo.list || "Inbox",
        color: listColor(todo.list || "Inbox"),
      },
    ],
    primaryAction,
    actions: [addTaskAction, ...actions],
  };
}
