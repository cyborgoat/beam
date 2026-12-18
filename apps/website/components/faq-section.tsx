import { ArrowUpRight, ChevronDown } from "lucide-react";
import { guidePath, pluginGuidePath, repository, site } from "@/lib/site";
import { StructuredData } from "@/components/structured-data";

const faqs = [
  {
    question: "What is Beam?",
    answer: "Beam is a free, open-source desktop launcher from x21labs. Use one keyboard shortcut to open apps, find local files and folders, calculate an answer or search a website.",
  },
  {
    question: "Which operating systems does Beam support?",
    answer: "Beam supports Macs with Apple silicon or Intel processors and PCs running Windows x64. There’s no official Linux installer.",
  },
  {
    question: "Does Beam work offline?",
    answer: "You can launch apps, search indexed files, preview supported files and use Calculator offline. Web searches, the online plugin directory and update checks need a connection.",
  },
  {
    question: "What does Beam search on my computer?",
    answer: "Beam indexes installed apps and the names and paths of files and folders in Desktop, Documents, Downloads, Pictures, Music and Videos (Movies on macOS) by default. Choose folders and file types in Settings → Search Scope. You can pause learning or clear local search history in General → Search Ranking.",
  },
  {
    question: "Can I use Beam with multiple monitors?",
    answer: "Move the pointer to the display where you want Beam to appear, then press the launcher shortcut. On macOS, Beam also opens over full-screen apps in the current Space.",
  },
  {
    question: "Which terminals can Beam open?",
    answer: "Beam supports Apple Terminal on macOS, Windows Terminal and Command Prompt on Windows, and Alacritty and Warp on both platforms. Choose a default in Settings → General → Startup.",
  },
  {
    question: "How do I install plugins?",
    answer: "Browse the Plugins page and choose Install in Beam, or open Settings → Plugins in the desktop app to install from your registry or a downloaded package.",
  },
  {
    question: "Can I build a plugin without compiling Beam?",
    answer: "Yes. Create a TypeScript project with pnpm create @x21labs/beam-plugin my-plugin, install its dependencies and run pnpm build. Open Settings → Plugins → Install from File… in your installed copy of Beam and choose the generated .beam-plugin file.",
  },
  {
    question: "How do I install Beam on macOS?",
    answer:
      "Open the downloaded .dmg, drag Beam into Applications, eject the disk image, and launch Beam from Applications.",
  },
  {
    question: "How do I open Beam on macOS if it’s blocked?",
    answer:
      "Beam’s macOS builds are ad hoc signed and aren’t notarized. Check the download source and see the full FAQ for the steps in System Settings → Privacy & Security.",
  },
  {
    question: "Why might Windows SmartScreen flag the installer?",
    answer:
      "The Windows installer is unsigned. Check where you downloaded it and review the installation notes in the full FAQ before continuing.",
  },
  {
    question: "Where do I find Settings or change the global shortcut?",
    answer:
      "Open Settings… from the macOS menu bar or Windows system tray (or type “beam settings” in Beam). Under General → Hotkeys, click any shortcut field to record a new combination.",
  },
];

export function FaqSection() {
  return (
    <div className="faq-layout">
      <StructuredData data={{
        "@type": "FAQPage",
        "@id": site + "/#faq",
        mainEntity: faqs.map(({ question, answer }) => ({
          "@type": "Question",
          name: question,
          acceptedAnswer: { "@type": "Answer", text: answer },
        })),
      }} />
      <div>
        <h2 id="faq-title" className="section-title">Beam FAQ</h2>
        <p className="mt-2 text-muted-foreground">
          Learn how to <a href={guidePath} className="underline underline-offset-4">find a file</a> or <a href={pluginGuidePath} className="underline underline-offset-4">build your first plugin</a>.
        </p>
        <p className="mt-4 text-sm">
          <a
            href={`${repository}/blob/main/docs/faq.md`}
            className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline"
          >
            Read the full FAQ on GitHub <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        </p>
      </div>
      <div className="faq-list">
        {faqs.map(({ question, answer }) => (
          <details key={question} className="faq-item">
            <summary className="faq-summary">
              <span>{question}</span>
              <ChevronDown size={16} aria-hidden="true" className="faq-chevron" />
            </summary>
            <p className="faq-answer">{answer}</p>
          </details>
        ))}
      </div>
    </div>
  );
}
