export const templates = [
  { name: "Search GitHub", alias: "gh", icon: "code", url: "https://github.com/search?q={query}" },
  { name: "Search Google", alias: "g", icon: "globe", url: "https://www.google.com/search?q={query}" },
  {
    name: "Search YouTube",
    alias: "yt",
    icon: "music",
    url: "https://www.youtube.com/results?search_query={query}",
  },
  {
    name: "Search Wikipedia",
    alias: "wiki",
    icon: "book",
    url: "https://en.wikipedia.org/w/index.php?search={query}",
  },
];

export const nativePlugins = [
  {
    id: "calculator",
    name: "Calculator",
    icon: "calculator",
    description: "Calculate expressions and copy answers from search.",
    about:
      "Type an expression in Beam and press Enter to copy the result. Choose decimal places, separators and what goes on the clipboard in Calculator settings.",
    examples: [
      { input: "24 * 365", description: "Calculate as you type in All." },
      { input: "= (12 + 8) / 4", description: "Use the prefix to request a calculation." },
      { input: "calc 100 / 3", description: "Start with your calculation alias." },
    ],
    previews: ["Try a calculation", "Number formatting"],
  },
  {
    id: "quicklinks",
    name: "Quicklinks",
    icon: "link",
    description: "Open websites and search them by name or alias.",
    about:
      "Save a website or turn a site search into a shortcut. Choose a starter template, review its alias and save it. Use {query} as a parameter value to pass a search term.",
    examples: [
      { input: "gh beam", description: "Search GitHub after saving the GitHub template." },
      { input: "wiki lunar eclipse", description: "Look up a topic with the Wikipedia template." },
      { input: "Search GitHub", description: "Press Enter to enter the search term separately." },
    ],
    previews: ["Starter templates", "Saved links"],
  },
];
