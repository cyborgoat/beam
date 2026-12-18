import { SiteHeader } from "@/components/site-header";
import { guidePath, pageMetadata, repository } from "@/lib/site";

export const metadata = pageMetadata(
  guidePath,
  "How to search files by name, folder, type or date | Beam",
  "Find files on macOS and Windows with Beam’s ext:, in:, type: and modified: filters. Preview matches, copy a path and check which folders Beam searches.",
);

const examples = [
  ["invoice ext:pdf in:downloads", "PDFs matching “invoice” anywhere under Downloads."],
  ["type:image modified:today", "Images that changed today, even if you forgot their names."],
  ["type:folder projects", "Folders matching “projects”, without files of the same name."],
  ["in:documents/reports modified:yesterday", "Items changed yesterday under Documents/Reports."],
  ["budget ext:xlsx ext:csv", "Spreadsheets matching “budget” with either extension."],
];

export default function FileSearchGuide() {
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only">Skip to content</a>
      <SiteHeader />
      <main id="main" className="site-wrap">
        <article className="mx-auto max-w-3xl space-y-10 py-12 leading-7 sm:py-16">
          <header>
            <a href="/#features" className="text-sm text-muted-foreground hover:underline">← Beam features</a>
            <h1 className="section-title mt-5 text-balance">When you remember everything but the file name</h1>
            <p className="mt-5 text-lg">You made a chart yesterday. It was a PNG, probably in Downloads. That’s enough to start a search in Beam.</p>
            <p className="mt-3">Press Option+Space on macOS or Alt+Space on Windows. Try <code>ext:png modified:yesterday</code>. If the list is long, add <code>in:downloads</code>. Use the arrow keys to choose a match and press Enter to open it.</p>
          </header>
          <section>
            <h2 className="text-2xl font-semibold tracking-tight">Find files by type, date or folder</h2>
            <p className="mt-3">Beam searches a local index of names and paths. If several files share a name, add a parent folder to the query or switch to Files for a longer list. The built-in file search does not search the text inside documents.</p>
            <dl className="my-5 divide-y divide-border border-y border-border">
              {examples.map(([query, result]) => (
                <div key={query} className="grid gap-2 py-4 sm:grid-cols-2 sm:gap-6">
                  <dt><code className="text-sm break-words">{query}</code></dt>
                  <dd className="text-muted-foreground">{result}</dd>
                </div>
              ))}
            </dl>
            <p>Combine filters in any order. Use <code>modified:today</code>, <code>modified:yesterday</code> or a local date such as <code>modified:2026-01-15</code>. The date refers to the last change to the file.</p>
          </section>
          <section>
            <h2 className="text-2xl font-semibold tracking-tight">Preview a result or open its folder</h2>
            <p className="mt-3">Press Shift+Space to preview the selected file. Beam shows the first 128 KiB of UTF-8 text or code and supports PDFs and common images up to 16 MiB. Press Esc to return to the results.</p>
            <p className="mt-3">Press Command+K on Mac or Ctrl+K on Windows to open Actions. Type “reveal” to locate the file in Finder or File Explorer. You can also copy its path or open a terminal in the containing folder.</p>
          </section>
          <section>
            <h2 className="text-2xl font-semibold tracking-tight">Choose which folders Beam searches</h2>
            <p className="mt-3">Type “search scope” in Beam. On first launch, Beam includes Desktop, Documents, Downloads, Pictures, Music and Videos (Movies on macOS) where available. You can remove any of them without deleting files. Adding a folder includes its subfolders.</p>
            <p className="mt-3">Choose Add Folder or the pencil beside a path. Browse or paste a path and save it. Reset to Defaults replaces the editable folders and keeps your file types. To control folders marked Apps · Automatic, toggle Applications in Result Types.</p>
            <p className="mt-3">On Windows, if an app saves documents in Roaming, choose Add Folder, then Browse Roaming to select its downloads folder. You can also paste a path like <code>{String.raw`%APPDATA%\MyApp\Downloads`}</code> in the editor. Replace MyApp with the app’s folder name.</p>
          </section>
          <section>
            <h2 className="text-2xl font-semibold tracking-tight">Why is a file missing?</h2>
            <ol className="mt-3 list-decimal space-y-2 pl-5">
              <li>Check that Beam watches the folder containing the file. Add it if needed.</li>
              <li>In Result Types, enable the file category or add the extension, such as <code>.blend</code>.</li>
              <li>Clear the filters and search again. If the file still doesn’t appear, use Refresh to rescan.</li>
            </ol>
          </section>
          <footer className="flex flex-wrap gap-x-6 gap-y-2 border-t border-border pt-5 text-sm underline underline-offset-4">
            <a href="/#shortcuts">Keyboard shortcuts</a>
            <a href={`${repository}/blob/main/docs/faq.md#can-i-turn-off-search-history`}>Search history settings</a>
            <a href="/#download">Download Beam</a>
          </footer>
        </article>
      </main>
    </>
  );
}
