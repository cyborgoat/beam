import { localizedPath, translator, type LanguageProps } from "@/lib/i18n";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { guidePath, installGuidePath, pluginGuidePath, site } from "@/lib/site";
import { StructuredData } from "@/components/structured-data";

export function FaqSection({ locale = "en" }: LanguageProps) {
  const t = translator(locale);
  const faqs = [
    {
      question: t("Is Beam free?"),
      answer: t("Yes. Beam is free and open source under the MIT license."),
    },
    {
      question: t("Which computers can run Beam?"),
      answer: t("Beam supports Apple silicon and Intel Macs, and Windows x64 PCs."),
    },
    {
      question: t("How do I install Beam?"),
      answer: t("On a Mac, open the DMG and drag Beam into Applications. On Windows, run the x64 installer and follow the prompts."),
      guide: installGuidePath,
      linkText: t("See installation steps"),
    },
    {
      question: t("Can I skip the first-run tour?"),
      answer: t("Yes. Skip keeps any changes you made. To replay the tour, open Settings → General → Help and choose Show beside Tutorial."),
    },
    {
      question: t("How do I stop Beam from opening at login?"),
      answer: t("New installs start Beam in the menu bar or system tray at login. Turn off Open at login in step two of the tour or in Settings → General → Startup."),
    },
    {
      question: t("Does Beam work offline?"),
      answer: t("Yes. You can launch apps, search local files, preview documents and run local plugin commands offline. Public webpage reading, web searches, hosted models, plugin downloads and update checks need an internet connection."),
    },
    {
      question: t("Do I need an AI account to use Beam?"),
      answer: t("No. Beam works without an AI account. To use Beam AI, connect a local or hosted OpenAI-compatible model in Settings → Beam AI. Your provider may charge for test prompts and chat messages."),
      guide: "/docs/ai-chat",
      linkText: t("Read the Beam AI guide"),
    },
    {
      question: t("Which webpages can Beam AI read?"),
      answer: t("Beam reads up to five public HTTPS links in each message. It can’t access content behind a login. Beam asks before following a link from a page it has read."),
      guide: "/docs/ai-chat#read-webpages",
      linkText: t("Read the Beam AI guide"),
    },
    {
      question: t("What comes with Beam?"),
      answer: t("Search, file previews, Favorites and Beam AI are built in. Install plugins separately for extra commands, desktop widgets and AI tools. Saved plugin commands can appear in search without giving a plugin access to everything you type."),
    },
    {
      question: t("When does Beam AI open a separate window?"),
      answer: t("Launcher chats open in a separate window on your third prompt or your next message after a tool saves a change. Use the sidebar to resume chats from the current profile. Plugin side chats stay in place."),
      guide: "/docs/ai-chat#organize-chat-history",
      linkText: t("Read the Beam AI guide"),
    },
    {
      question: t("What can Beam AI see or change?"),
      answer: t("Your model receives your messages, pasted URLs, attached files and text from pages you share. Beam saves snapshots with the chat and resends them on follow-ups. Installing a plugin tagged Beam AI enables tool calls unless you turned them off. Enabled tools can share private data with the model. You review proposed changes before Beam applies them."),
      guide: "/docs/ai-chat#what-your-provider-receives",
      linkText: t("Read the Beam AI guide"),
    },
    {
      question: t("What does Beam search on my computer?"),
      answer: t("Beam finds installed apps automatically. Beam searches file and folder names and paths. Document contents stay out of the search index. Choose folders and file types in Settings → Search Scope."),
    },
    {
      question: t("What if a search fails?"),
      answer: t("Choose Retry to repeat the search with the same words and filters. If there’s no selectable result, press Enter to retry."),
      guide: guidePath + "#why-is-a-file-missing",
      linkText: t("File search guide"),
    },
    {
      question: t("Can I turn off search history?"),
      answer: t("Yes. Beam stores ranking history on your computer. In Settings → General → Search Ranking, turn off Learn from opened items and Remember search preferences. Choose Clear search history to erase existing entries."),
    },
  ];
  return (
    <div className="faq-layout">
      <StructuredData data={{
        "@type": "FAQPage",
        "@id": site + localizedPath("/#faq", locale),
        mainEntity: faqs.map(({ question, answer }) => ({
          "@type": "Question",
          name: question,
          acceptedAnswer: { "@type": "Answer", text: answer },
        })),
      }} />
      <div>
        <h2 id="faq-title" className="section-title">{t("Beam FAQ")}</h2>
        <p className="mt-2 text-muted-foreground">
          {t("Learn how to")} <a href={guidePath} className="underline underline-offset-4">{t("find a file")}</a> {t("or")} <a href={pluginGuidePath} className="underline underline-offset-4">{t("build your first plugin")}</a>{t(".")}
        </p>
        <p className="mt-4 text-sm">
          <a
            href="/docs"
            className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline"
          >
            {t("Browse documentation")} <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        </p>
      </div>
      <div className="faq-list">
        {faqs.map(({ question, answer, guide, linkText }) => (
          <details key={question} className="faq-item">
            <summary className="faq-summary">
              <span>{question}</span>
              <ChevronDown size={16} aria-hidden="true" className="faq-chevron" />
            </summary>
            <p className="faq-answer">
              {answer}
              {guide && <> <a href={guide} className="underline underline-offset-4">{linkText}</a>{t(".")}</>}
            </p>
          </details>
        ))}
      </div>
    </div>
  );
}
