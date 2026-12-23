"use client";

import { ArrowLeft, ArrowUpRight, MousePointerClick } from "lucide-react";
import { useState } from "react";
import { aiDemos } from "@/lib/ai-demos";
import { ChatDemo } from "./chat-demo";

export function AiShowcase({ autoPlay }: { autoPlay: boolean }) {
  const [index, setIndex] = useState(0);
  const [interactive, setInteractive] = useState(false);
  const demo = aiDemos[index];

  return (
    <>
      {interactive ? <ChatDemo /> : (
        <div className="ai-player">
          <div className="ai-chapters" role="group" aria-label="Beam AI demos">
            {aiDemos.map(({ id, title }, i) => (
              <button key={id} type="button" aria-pressed={i === index} onClick={() => setIndex(i)}>
                {title}
              </button>
            ))}
          </div>
          <video key={demo.id} controls muted playsInline preload="metadata" autoPlay={autoPlay}
            aria-label={demo.description} poster={`/ai/${demo.id}-poster.webp`}
            onEnded={() => {
              if (autoPlay && index + 1 < aiDemos.length) setIndex(index + 1);
            }}>
            <source src={`/ai/${demo.id}.mp4`} type="video/mp4" />
            <source src={`/ai/${demo.id}.webm`} type="video/webm" />
          </video>
        </div>
      )}
      <div className="ai-actions">
        {!interactive && <p>{demo.caption}</p>}
        <button type="button" onClick={() => setInteractive(value => !value)}>
          {interactive ? <><ArrowLeft size={14} />Back to videos</> : <><MousePointerClick size={14} />Try it yourself</>}
        </button>
        <a href="/docs/ai-chat">Set up Beam AI <ArrowUpRight size={14} /></a>
      </div>
    </>
  );
}
