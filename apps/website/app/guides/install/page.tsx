import { SiteHeader } from "@/components/site-header";
import { PlatformIcon } from "@/components/platform-icon";
import { guidePath, installGuidePath, pageMetadata, repository } from "@/lib/site";

export const metadata = pageMetadata(
  installGuidePath,
  "Install Beam on macOS or Windows | Beam",
  "Choose the right Beam installer, understand Gatekeeper and SmartScreen warnings, and open the launcher for the first time.",
);

export default function InstallGuide() {
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only">Skip to content</a>
      <SiteHeader />
      <main id="main" className="site-wrap">
        <article className="mx-auto max-w-3xl space-y-10 py-12 leading-7 sm:py-16 [&_a]:underline [&_a]:underline-offset-4">
          <header>
            <h1 className="section-title">Install Beam</h1>
            <p className="mt-4 text-lg">
              Get Beam from the <a href="/#download">download section</a> or{" "}
              <a href={`${repository}/releases`}>x21labs/beam on GitHub</a>.
              Check where the file came from before you open it.
            </p>
            <nav aria-label="Installation steps" className="mt-5 flex flex-wrap gap-x-6 gap-y-2 text-sm font-medium">
              <a href="#macos">macOS</a>
              <a href="#windows">Windows</a>
              <a href="#first-search">Your first search</a>
            </nav>
          </header>
          <p className="border-l-2 border-amber-500 pl-4">
            <strong>When to stop.</strong> If your computer reports malware, a damaged file or a block by your organization,
            cancel the installation. Keep security protections on. On a managed device, ask your administrator for help.
          </p>
          <section id="macos" className="space-y-3">
            <h2 className="flex items-center gap-3 text-2xl font-semibold tracking-tight"><PlatformIcon platform="macOS" /> macOS</h2>
            <ol className="list-decimal space-y-2 pl-5">
              <li>Open <strong>Apple menu → About This Mac</strong>. For an Apple M-series chip, download the Apple silicon DMG. For an Intel processor, choose the Intel DMG.</li>
              <li>Open the DMG, drag Beam into <strong>Applications</strong>, then eject the disk image.</li>
              <li>Open Beam from Applications. The app has an ad hoc signature and Apple hasn’t notarized it, so macOS may say it can’t verify Beam.</li>
              <li>If you see that verification warning and trust this copy, dismiss the alert. Go to <strong>System Settings → Privacy &amp; Security</strong>. Under Security, find Beam, choose <strong>Open Anyway</strong> and confirm when prompted.</li>
            </ol>
            <a className="text-sm text-muted-foreground" href="https://support.apple.com/en-us/102445">Apple’s guide to opening downloaded apps</a>
          </section>
          <section id="windows" className="space-y-3">
            <h2 className="flex items-center gap-3 text-2xl font-semibold tracking-tight"><PlatformIcon platform="Windows" /> Windows</h2>
            <ol className="list-decimal space-y-2 pl-5">
              <li>Download and open the <strong>Windows x64</strong> installer ending in <code>windows-x64.exe</code>.</li>
              <li>The installer is unsigned. If SmartScreen says “Windows protected your PC” for an unrecognized app, select <strong>More info</strong> and check the file name. Only choose <strong>Run anyway</strong> if it’s available and you trust this download.</li>
              <li>Follow the installer prompts, then open Beam from the Start menu.</li>
            </ol>
            <a className="text-sm text-muted-foreground" href="https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/publish-first-app#step-6-handle-smartscreen-for-new-apps">Microsoft’s explanation of SmartScreen warnings</a>
          </section>
          <section id="first-search" className="space-y-3 border-t border-border pt-7">
            <h2 className="text-2xl font-semibold tracking-tight">Your first search</h2>
            <p>Press <strong>Option+Space</strong> on Mac or <strong>Alt+Space</strong> on Windows. Type <strong>Calculator</strong>, select the app with the arrow keys and press Enter. Press Esc to hide Beam.</p>
            <p>If the shortcut doesn’t work, choose <strong>Open Beam</strong> from the menu bar or system tray. You can change the shortcut in <strong>Settings → General → Hotkeys</strong>.</p>
            <p className="flex flex-wrap gap-x-6 text-sm"><a href={guidePath}>Find a file</a><a href="/#shortcuts">Keyboard shortcuts</a><a href="/#faq">Beam FAQ</a></p>
          </section>
        </article>
      </main>
    </>
  );
}
