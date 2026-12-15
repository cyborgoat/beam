import {
  defineCommand,
  definePlugin,
  type PluginView,
  type RenderContext,
} from "@beam/plugin-sdk";
import { handleTodoEvent } from "./events";
import { createDraft, type TodoState } from "./model";
import { loadTodos } from "./storage";
import { renderDetailView } from "./views/detail";
import { renderFormView } from "./views/form";
import { renderListView } from "./views/list";

function renderScreen(state: TodoState, ctx: RenderContext): PluginView {
  if (state.screen === "form") {
    return renderFormView(state, ctx);
  }
  if (state.screen === "detail" && state.detailId) {
    const todo = state.todos.find((t) => t.id === state.detailId);
    if (todo) return renderDetailView(todo);
  }
  return renderListView(state, ctx);
}

const listCommand = defineCommand<TodoState>({
  async init(ctx) {
    const todos = await loadTodos(ctx);
    return {
      todos,
      screen: "list",
      startedInForm: false,
      search: ctx.argument ?? "",
      filter: "all",
      showCompleted: null,
      detailId: null,
      draft: null,
    };
  },
  render: renderScreen,
  onEvent: handleTodoEvent,
});

const addCommand = defineCommand<TodoState>({
  async init(ctx) {
    const todos = await loadTodos(ctx);
    return {
      todos,
      screen: "form",
      startedInForm: true,
      search: "",
      filter: "all",
      showCompleted: null,
      detailId: null,
      draft: createDraft(ctx.preferences, ctx.argument ?? ""),
    };
  },
  render: renderScreen,
  onEvent: handleTodoEvent,
});

definePlugin({
  preferredHeight: 580,
  commands: {
    list: listCommand,
    add: addCommand,
  },
});
