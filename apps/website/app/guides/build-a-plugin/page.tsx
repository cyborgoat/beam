import { List, PanelTop, TextCursorInput } from "lucide-react";
import { SiteHeader } from "@/components/site-header";
import { StarterDemo } from "@/components/starter-demo";
import { pageMetadata, pluginGuidePath, repository } from "@/lib/site";

export const metadata = pageMetadata(
  pluginGuidePath,
  "Build your first Beam plugin with TypeScript | Beam",
  "Create a standalone Beam command with the TypeScript SDK, build a .beam-plugin file and test it in the installed launcher on macOS or Windows.",
);

const reference = repository + "/blob/main/docs/plugin-developer-guide.md";
const catalog = "https://github.com/x21labs/beam-plugins";
const views = [
  { icon: List, name: "List", file: "list", text: "Search a collection and act on a selected row. Keep the row ID stable as the results change." },
  { icon: TextCursorInput, name: "Form", file: "form", text: "Collect a few values at once. Validate the fields on submit and show the user what to fix." },
  { icon: PanelTop, name: "Detail", file: "detail", text: "Show one result with its metadata. Give it a primary action, such as expanding a summary." },
];

export default function BuildPluginGuide() {
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only">Skip to content</a>
      <SiteHeader />
      <main id="main" className="site-wrap">
        <article className="plugin-guide mx-auto max-w-5xl py-10 sm:py-16">
          <a href="/plugins" className="text-sm text-muted-foreground hover:underline">← Beam plugins</a>
          <header className="mt-7 grid items-center gap-7 md:grid-cols-2 md:gap-12">
            <div>
              <h1 className="section-title text-balance">Build your first Beam plugin</h1>
              <p className="mt-5 text-lg leading-8">Start with a command that greets you by name. It’s small enough to see how a few words in the launcher become a view you can interact with.</p>
              <p className="mt-4 leading-7 text-muted-foreground">You write the command in TypeScript. Beam draws the interface, handles keyboard navigation and asks for any permissions your plugin needs.</p>
            </div>
            <StarterDemo />
          </header>
          <section>
            <h2>1. Create a standalone project</h2>
            <p>Install <a href="/#download">Beam</a>, Node.js 24 or later and pnpm 12.28.0. Open a terminal in your projects folder. The generator creates a standalone project that gets the <a href="https://www.npmjs.com/package/@x21labs/beam-plugin-sdk">Beam SDK</a> from npm. You don’t need a copy of the Beam source code.</p>
            <pre><code>{`pnpm create @x21labs/beam-plugin my-plugin
cd my-plugin
pnpm install --frozen-lockfile
pnpm build`}</code></pre>
            <p>The build checks the TypeScript and manifest, then packages the command and SDK in <code>my-plugin.beam-plugin</code>. Look for it in the new project folder.</p>
          </section>
          <section>
            <h2>2. Run it in Beam</h2>
            <p>Open <strong>Settings → Plugins → Install from File…</strong> and choose the bundle. The starter requests no permissions.</p>
            <p>Open Beam with Option+Space on macOS or Alt+Space on Windows. Type <code>my-plugin Ada</code> and choose <strong>My Plugin Greeting</strong>. Press Enter to toggle between “Hello, Ada!” and “HELLO, ADA!” Press Esc to return to the launcher.</p>
          </section>
          <section>
            <h2>3. Change the greeting</h2>
            <p>In <code>manifest.json</code>, the alias <code>my-plugin</code> identifies the command as you type. Its ID, <code>show</code>, connects it to the handler in <code>src/index.ts</code>. Find <code>init</code> in that file and change the greeting to “Welcome”.</p>
            <pre><code>{'init(ctx) {\n  const name = ctx.argument?.trim() || "world";\n  return { message: `Welcome, ${name}!`, upper: false };\n},'}</code></pre>
            <p><code>init</code> reads the words after the alias. <code>render</code> turns that state into a detail view. When you press Enter, <code>onEvent</code> flips <code>upper</code> and Beam draws the new message.</p>
            <p>Run <code>pnpm build</code> again and reinstall the file. Beam runs the installed copy. You can reuse the same version while testing. Try <code>my-plugin Ada</code> again and look for “Welcome, Ada!”</p>
          </section>
          <section>
            <h2>Choose a view for your next command</h2>
            <p>The <a href={catalog + "/tree/main/examples/views"}>Views walkthrough</a> puts three commands in one installable example. Each starts with fresh data. Open a source file below to see how the command handles input.</p>
            <div className="mt-6 grid gap-6 sm:grid-cols-3">
              {views.map(({ icon: Icon, name, text, file }) => (
                <div key={file}>
                  <Icon size={21} aria-hidden="true" />
                  <h3 className="mt-3 font-semibold">{name}</h3>
                  <p className="mb-3 text-sm">{text}</p>
                  <a className="text-sm" href={catalog + "/blob/main/examples/views/src/" + file + ".ts"}>Read {file}.ts →</a>
                </div>
              ))}
            </div>
          </section>
          <section>
            <h2>Give related commands a shared shortcut</h2>
            <p>The starter’s alias opens one command. If your plugin grows to include several actions, you can give it a search prefix. For example, <code>rec</code> could list commands, <code>rec list</code> could show records and <code>rec new First draft</code> could pass “First draft” to the creation form.</p>
            <p>Grouped aliases are available in the Beam development build. See the <a href={reference + "#grouped-aliases"}>manifest example</a> and <a href={reference + "#migrate-an-existing-plugin"}>migration steps</a>. People using Beam 0.1.0 can find each command by name.</p>
          </section>
          <section>
            <h2>Share the bundle</h2>
            <p>Send the <code>.beam-plugin</code> file to someone with Beam. They can install it without Node.js. For updates, keep the plugin ID and increase the manifest version. To list it in the directory, follow the <a href={catalog + "#submit-a-plugin"}>submission guide</a>.</p>
            <p>See the <a href={reference}>developer reference</a> for permissions, storage and SDK APIs. If you get stuck, start with <a href={reference + "#troubleshooting"}>troubleshooting</a>.</p>
          </section>
        </article>
      </main>
    </>
  );
}
