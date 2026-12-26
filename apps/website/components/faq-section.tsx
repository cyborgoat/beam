import { ArrowUpRight, ChevronDown } from "lucide-react";
import { guidePath, installGuidePath, pluginGuidePath, site } from "@/lib/site";
import { StructuredData } from "@/components/structured-data";

const faqs = [
  {
    question: "Is Beam free?",
    answer: "Yes. Beam is free and open source under the MIT license.",
  },
  {
    question: "Which computers can run Beam?",
    answer: "Beam supports Apple silicon and Intel Macs, and Windows x64 PCs.",
  },
  {
    question: "Why do I see a security warning when installing Beam?",
    answer: "Beam is still in development. Apple hasn’t notarized the Mac app, and the Windows installer is unsigned. Only continue if you trust the download source. Stop if the warning mentions malware or a damaged file.",
    guide: installGuidePath,
  },
  {
    question: "Does Beam work offline?",
    answer: "Yes. You can launch apps, search local files, preview documents and run local plugin commands offline. Public webpage reading, web searches, hosted models, plugin downloads and update checks need an internet connection.",
  },
  {
    question: "Do I need an AI account to use Beam?",
    answer: "No. Beam AI sends no model requests until you connect a provider and send a message. Use a local or hosted OpenAI-compatible model, or disable chat in Settings → Beam AI. Your provider may charge for usage.",
    guide: "/docs/ai-chat",
  },
  {
    question: "Do I need a browser extension to read webpages?",
    answer: "Beam reads public HTTPS links when you send them in chat. For signed-in pages, set up the optional Beam Reader extension locally in Chrome or Edge. Allow the site, leave the exact tab open and approve each page before sharing it.",
    guide: "/docs/ai-chat#read-webpages",
  },
  {
    question: "What comes with Beam?",
    answer: "Search, file previews, Favorites and Beam AI are built in. Install plugins separately for extra commands, desktop widgets and AI tools. Saved plugin commands can appear in search without giving a plugin access to everything you type.",
  },
  {
    question: "What can Beam AI see or change?",
    answer: "Your model receives your messages, pasted URLs, attached files and text from pages you share. Beam saves snapshots with the chat and resends them on follow-ups. Plugin tools start off. Enabled tools can share private data with the model. You review proposed changes before Beam applies them.",
    guide: "/docs/ai-chat#what-your-provider-receives",
  },
  {
    question: "What does Beam search on my computer?",
    answer: "Beam finds installed apps automatically. Beam searches file and folder names and paths. Document contents stay out of the search index. Choose folders and file types in Settings → Search Scope.",
  },
  {
    question: "Can I turn off search history?",
    answer: "Yes. Beam stores ranking history on your computer. In Settings → General → Search Ranking, turn off Learn from opened items and Remember search preferences. Choose Clear search history to erase existing entries.",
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
            href="/docs"
            className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline"
          >
            Browse documentation <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        </p>
      </div>
      <div className="faq-list">
        {faqs.map(({ question, answer, guide }) => (
          <details key={question} className="faq-item">
            <summary className="faq-summary">
              <span>{question}</span>
              <ChevronDown size={16} aria-hidden="true" className="faq-chevron" />
            </summary>
            <p className="faq-answer">
              {answer}
              {guide && <> <a href={guide} className="underline underline-offset-4">{guide === installGuidePath ? "See installation steps" : "Read the Beam AI guide"}</a>.</>}
            </p>
          </details>
        ))}
      </div>
    </div>
  );
}
