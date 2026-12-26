"use client";

import { translator, type LanguageProps } from "@/lib/i18n";
import { ArrowLeft, ArrowUpRight, MousePointerClick } from "lucide-react";
import { useState } from "react";
import { getAiDemos } from "@/lib/ai-demos";
import { ChatDemo } from "./chat-demo";
import { useDemoVideo } from "./use-demo-video";

export function AiShowcase({ locale = "en" }: LanguageProps) {
  const t = translator(locale);
  const aiDemos = getAiDemos(t);
  const [index, setIndex] = useState(0);
  const [interactive, setInteractive] = useState(false);
  const demo = aiDemos[index];
  const { video, setPaused, visible, reduced } = useDemoVideo();

  return (
    <div className="ai-preview">
      {interactive ? <ChatDemo locale={locale} /> : (
        <div className="ai-player">
          <div className="ai-chapters" role="group" aria-label={t("Beam AI demos")}>
            {aiDemos.map(({ id, title }, i) => (
              <button key={id} type="button" aria-pressed={i === index} onClick={() => setIndex(i)}>
                {title}
              </button>
            ))}
          </div>
          <video key={demo.id} ref={video} controls muted playsInline preload="none"
            onPlay={() => setPaused(false)}
            onPause={event => { if (visible && !event.currentTarget.ended) setPaused(true); }}
            aria-label={demo.description} poster={`/ai/${demo.id}-poster.webp`}
            onEnded={() => {
              if (!reduced && index + 1 < aiDemos.length) setIndex(index + 1);
            }}>
            <source src={`/ai/${demo.id}.mp4`} type="video/mp4" />
            <source src={`/ai/${demo.id}.webm`} type="video/webm" />
          </video>
        </div>
      )}
      <div className="ai-actions">
        {!interactive && <p>{demo.caption}</p>}
        <button type="button" onClick={() => setInteractive(value => !value)}>
          {interactive ? <><ArrowLeft size={14} />{t("Back to videos")}</> : <><MousePointerClick size={14} />{t("Try the review")}</>}
        </button>
        <a href="/docs/ai-chat">{t("Set up Beam AI")} <ArrowUpRight size={14} /></a>
      </div>
    </div>
  );
}
