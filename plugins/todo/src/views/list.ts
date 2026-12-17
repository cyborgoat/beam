import type {
  FilterGroup,
  ListAccessory,
  ListItem,
  ListSection,
  ListView,
  RenderContext,
} from "@beam/plugin-sdk";
import {
  availableLists,
  bucketForTodo,
  compareTodos,
  formatShortDate,
  formatTodayLabel,
  greetingTitle,
  listColor,
  showsCompleted,
  PRIORITY_COLOR,
  PRIORITY_LABEL,
  todayIso,
  type DateBucket,
  type Priority,
  type TodoItem,
  type TodoState,
} from "../model";

import { addTaskAction, completedVisibilityAction, taskActions } from "../actions";

const BUCKET_ORDER: DateBucket[] = [
  "overdue",
  "today",
  "tomorrow",
  "this_week",
  "upcoming",
  "no_date",
  "completed",
];

function bucketHeading(bucket: DateBucket): { title: string; subtitle?: string } {
  switch (bucket) {
    case "overdue":
      return { title: "Overdue" };
    case "today":
      return { title: "Today", subtitle: formatTodayLabel() };
    case "tomorrow":
      return { title: "Tomorrow" };
    case "this_week":
      return { title: "Next Week" };
    case "upcoming":
      return { title: "Upcoming" };
    case "no_date":
      return { title: "Backlog" };
    case "completed":
      return { title: "Completed" };
  }
}

function activeFilterLabel(state: TodoState): string {
  if (state.filter === "all") return "All Tasks";
  if (state.filter.startsWith("list:")) return state.filter.slice(5);
  if (state.filter.startsWith("priority:")) {
    const p = state.filter.slice(9) as Priority;
    return `${PRIORITY_LABEL[p] ?? "Priority"} Priority`;
  }
  return "All Tasks";
}

function matchesFilter(todo: TodoItem, state: TodoState, showCompleted: boolean): boolean {
  if (!showCompleted && todo.completed) return false;
  if (state.filter.startsWith("list:") && todo.list !== state.filter.slice(5)) {
    return false;
  }
  if (state.filter.startsWith("priority:") && todo.priority !== state.filter.slice(9)) {
    return false;
  }
  const q = state.search.trim().toLowerCase();
  if (!q) return true;
  return (
    todo.title.toLowerCase().includes(q) ||
    todo.notes.toLowerCase().includes(q) ||
    todo.list.toLowerCase().includes(q)
  );
}

export function renderListView(state: TodoState, ctx: RenderContext): ListView {
  const primary = ctx.preferences.primary_action === "Toggle Complete" ? "toggle" : "open";
  const showCompleted = showsCompleted(state, ctx);
  const today = todayIso();

  const openTodos = state.todos.filter((t) => !t.completed);
  const dueTodayCount = openTodos.filter((t) => t.dueDate === today).length;
  const overdueCount = openTodos.filter((t) => t.dueDate !== "" && t.dueDate < today).length;

  let subtitle = "You have no tasks due today.";
  if (overdueCount > 0 && dueTodayCount > 0) {
    subtitle = `${overdueCount} overdue and ${dueTodayCount} due today.`;
  } else if (overdueCount > 0) {
    subtitle = `You have ${overdueCount} overdue ${overdueCount === 1 ? "task" : "tasks"}.`;
  } else if (dueTodayCount > 0) {
    subtitle = `You have ${dueTodayCount} ${dueTodayCount === 1 ? "task" : "tasks"} planned for today.`;
  } else if (openTodos.length > 0) {
    subtitle = `${openTodos.length} open ${openTodos.length === 1 ? "task" : "tasks"} in your lists.`;
  }

  const nextUp = [...openTodos].sort(compareTodos)[0];
  const secondarySubtitle = nextUp
    ? `${nextUp.title}${nextUp.dueDate ? ` · ${formatShortDate(nextUp.dueDate)}` : ""}`
    : "Nothing left. You’re done for now.";

  const filtered = state.todos.filter((t) => matchesFilter(t, state, showCompleted)).sort(compareTodos);
  const grouped = new Map<DateBucket, TodoItem[]>();
  for (const todo of filtered) {
    const bucket = bucketForTodo(todo);
    const list = grouped.get(bucket) ?? [];
    list.push(todo);
    grouped.set(bucket, list);
  }

  const sections: ListSection[] = [];
  for (const bucket of BUCKET_ORDER) {
    const items = grouped.get(bucket);
    if (!items || items.length === 0) continue;
    if (ctx.preferences.sort_order === "Title") items.sort((a, b) => a.title.localeCompare(b.title));
    if (ctx.preferences.sort_order === "Newest first") items.sort((a, b) => b.createdAt - a.createdAt);
    const heading = bucketHeading(bucket);
    sections.push({
      id: bucket,
      title: heading.title,
      subtitle: heading.subtitle,
      items: items.map((todo): ListItem => {
        const accessories: ListAccessory[] = [];
        if (todo.priority !== "none" && !todo.completed) {
          accessories.push({
            text: PRIORITY_LABEL[todo.priority],
            color: PRIORITY_COLOR[todo.priority],
          });
        }
        if (state.filter === "all" && todo.list) {
          accessories.push({
            text: todo.list,
            color: listColor(todo.list),
          });
        }

        const { actions, openAction, primaryAction, toggle } = taskActions(todo, primary);
        return {
          id: todo.id,
          title: todo.title,
          subtitle: todo.notes ? todo.notes.split("\n")[0] : undefined,
          meta: todo.dueDate ? formatShortDate(todo.dueDate) : "Anytime",
          metaColor:
            !todo.completed && todo.dueDate !== "" && todo.dueDate < today
              ? "red"
              : todo.dueDate === today
                ? "blue"
                : "muted",
          completed: todo.completed,
          leading: {
            kind: "check",
            color: todo.completed ? "green" : PRIORITY_COLOR[todo.priority],
            checked: todo.completed,
            label: `Completion for ${todo.title}`,
            actionId: toggle.id,
            payload: toggle.payload,
          },
          accessories,
          openAction,
          primaryAction,
          actions,
        };
      }),
    });
  }

  const lists = availableLists(state.todos, ctx.preferences.default_list ?? "Inbox");
  const filterGroups: FilterGroup[] = [
    {
      options: [
        {
          value: "all",
          label: "All Tasks",
          icon: "inbox",
          count: openTodos.length,
          checked: state.filter === "all",
        },
      ],
    },
    {
      title: "Lists",
      options: lists.map((name) => ({
        value: `list:${name}`,
        label: name,
        color: listColor(name),
        count: openTodos.filter((t) => t.list === name).length,
        checked: state.filter === `list:${name}`,
      })),
    },
    {
      title: "Priority",
      options: (["high", "medium", "low"] as const).map((p) => ({
        value: `priority:${p}`,
        label: `${PRIORITY_LABEL[p]} Priority`,
        color: PRIORITY_COLOR[p],
        count: openTodos.filter((t) => t.priority === p).length,
        checked: state.filter === `priority:${p}`,
      })),
    },
    {
      title: "View",
      options: [
        {
          value: "toggle:completed",
          label: "Show Completed",
          icon: "check-square",
          count: state.todos.filter((t) => t.completed).length,
          checked: showCompleted,
        },
      ],
    },
  ];

  return {
    kind: "list",
    title: "My Todos",
    badge: { icon: "check-square", label: "My Todos" },
    searchPlaceholder: "Filter by title…",
    searchValue: state.search,
    header: !sections.length || state.search.trim()
      ? undefined
      : {
          title: greetingTitle(),
          subtitle,
          secondaryTitle: "Next Up",
          secondarySubtitle,
        },
    filter: {
      id: "todo-filter",
      label: activeFilterLabel(state),
      value: state.filter,
      icon: "list-todo",
      searchable: true,
      placeholder: "Search lists or priority…",
      groups: filterGroups,
    },
    sections,
    emptyState: {
      title: state.todos.length ? "No matching tasks" : "No tasks yet",
      description: state.todos.length
        ? "Try a different filter or create a new task."
        : "Add your first task, then set a priority or a due date.",
      action: addTaskAction,
    },
    primaryAction: addTaskAction,
    actions: [addTaskAction, completedVisibilityAction(showCompleted)],
  };
}
