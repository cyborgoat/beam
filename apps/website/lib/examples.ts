import { AppWindow, Eye, FolderSearch, PanelsTopLeft, Puzzle } from "lucide-react";

export const examples = [
  {
    id: "launch",
    icon: AppWindow,
    title: "Launch apps and calculate",
    description: "Type “vsc” to find VS Code or enter “2400 * 3.85” to calculate a total. Press Enter to copy the answer.",
    alt: "Beam finds Visual Studio Code by its initials, then calculates 2400 × 3.85 and shows 9,240.",
  },
  {
    id: "files",
    icon: FolderSearch,
    title: "Search and filter files",
    description: "Type “brief ext:pdf in:documents” to find matching PDFs in your Documents folder.",
    alt: "Adding file type and folder filters narrows the results to two PDF files.",
  },
  {
    id: "documents",
    icon: Eye,
    title: "Preview PDFs and Markdown",
    description: "Press Shift+Space to preview a PDF, then use the page arrows to navigate. In a notes plugin, choose Preview to see your Markdown as a formatted checklist.",
    alt: "A two-page PDF preview is followed by a Markdown note switching from source text to a formatted checklist.",
  },
  {
    id: "plugins",
    icon: Puzzle,
    title: "Explore plugins",
    description: "Open Settings → Plugins → Registry. Search for a tool and browse its screenshots before installing it.",
    alt: "The plugin registry is filtered by “color” and shows two screenshots of a color picker.",
  },
  {
    id: "editor",
    icon: PanelsTopLeft,
    title: "Edit notes in a tabbed window",
    description: "Choose Pop Out in a supported notes plugin. Use + to start another note and switch between drafts in one separate window.",
    alt: "A third tab opens in a separate editor window. The writer adds a print run of 2,400 copies and switches between two drafts.",
  },
];
