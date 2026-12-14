import { ArrowUpRight, ChevronDown } from "lucide-react";

const FAQ_URL = "https://github.com/x21labs/beam/blob/main/docs/faq.md";

const faqs = [
  {
    question: "How do I install plugins?",
    answer: "Browse the Plugins page and choose Install in Beam, or open Settings → Plugins in the desktop app to install from your registry or a downloaded package.",
  },
  {
    question: "How do I install Beam on macOS?",
    answer:
      "Open the downloaded .dmg, drag Beam into Applications, eject the disk image, and launch Beam from Applications.",
  },
  {
    question: "How do I open Beam on macOS if it’s blocked?",
    answer:
      "Try opening Beam from Applications first. Then open System Settings → Privacy & Security, scroll to the security section near the bottom, and click Open Anyway.",
  },
  {
    question: "How do I run the Windows installer if SmartScreen appears?",
    answer:
      "Click More info, then click Run anyway to continue installing Beam.",
  },
  {
    question: "Where do I find Settings or change the global shortcut?",
    answer:
      "Open Settings… from the macOS menu bar or Windows system tray (or type “settings” in Beam). Under General → Hotkeys, click any shortcut field to record a new combination.",
  },
];

export function FaqSection() {
  return (
    <div className="faq-layout">
      <div>
        <h2 id="faq-title" className="section-title">Install &amp; FAQ</h2>
        <p className="mt-2 text-muted-foreground">
          Quick steps to install Beam, open it on first launch, and customize your setup.
        </p>
        <p className="mt-4 text-sm">
          <a
            href={FAQ_URL}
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
