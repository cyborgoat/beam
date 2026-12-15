export const wikipedia = {
  name: "Search Wikipedia",
  alias: "wiki",
  term: "lunar eclipse",
  icon: "book",
  url: "https://en.wikipedia.org/w/index.php?search={query}",
};

export const templates = [
  {
    name: "Search GitHub",
    alias: "gh",
    term: "beam launcher",
    icon: "code",
    url: "https://github.com/search?q={query}",
  },
  {
    name: "Search Google",
    alias: "g",
    term: "northern lights",
    icon: "globe",
    url: "https://www.google.com/search?q={query}",
  },
  {
    name: "Search YouTube",
    alias: "yt",
    term: "live jazz",
    icon: "music",
    url: "https://www.youtube.com/results?search_query={query}",
  },
  wikipedia,
];
