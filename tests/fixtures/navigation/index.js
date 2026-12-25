let nested = false;
let searchValue = "";
self.onmessage = ({ data }) => {
  if (data.type !== "mount" && data.type !== "event") return;
  const event = data.event;
  if (event?.type === "action") nested = true;
  if (event?.type === "pop") nested = false;
  if (event?.type === "search_change") searchValue = event.value;
  const view = nested ? {
    kind: "form", title: "Nested form", canGoBack: true, navigationKey: "child",
    fields: [{ kind: "text", id: "name", label: "Fixture name", value: "" }],
    submitActionId: "save", submitLabel: "Save fixture",
  } : {
    kind: "list", title: "Navigation", canGoBack: false, navigationKey: "root",
    searchPlaceholder: "Search fixtures", searchValue,
    sections: [{ id: "fixtures", title: "Fixtures", items: [{ id: "child", title: "Open fixture", primaryAction: { id: "open", label: "Open" } }] }],
  };
  self.postMessage({ type: "render", view, eventId: data.eventId });
};
self.postMessage({ type: "ready", protocolVersion: 1, capabilities: ["eventAck"], acknowledgesEvents: true });
