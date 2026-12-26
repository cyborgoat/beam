import type { Translator } from "./i18n";

export const getAiDemos = (t: Translator) => [
  {
    id: "web",
    title: t("Read a page"),
    caption: t("Ask what’s left on a launch checklist."),
    description: t("A pasted HTTPS link appears as a source in Beam AI. The answer lists three unfinished tasks from the trail guide launch page."),
  },
  {
    id: "links",
    title: t("Follow a link"),
    caption: t("Check the printer’s deadline in the same chat."),
    description: t("Expand the page’s links, choose Read in chat beside Print schedule and approve the page. The printer needs the PDF by noon on Thursday."),
  },
  {
    id: "todos",
    title: t("Review tasks"),
    caption: t("Add two tasks and leave printing for later."),
    description: t("Beam AI proposes three changes through a task plugin. Uncheck printing, apply two changes and see the tasks added to Work."),
  },
];
