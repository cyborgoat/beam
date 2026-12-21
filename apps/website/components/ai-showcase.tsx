"use client";

import * as Tabs from "@radix-ui/react-tabs";
import {
  ArrowLeft, ArrowUpRight, CheckSquare, Maximize, MessageSquare, Minimize,
  MousePointerClick, Pause, Play, Sparkles, StickyNote,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { aiDemos } from "@/lib/ai-demos";
import { ChatDemo } from "./chat-demo";

const icons = [MessageSquare, CheckSquare, StickyNote];
const clock = (seconds: number) => "0:" + String(Math.floor(seconds)).padStart(2, "0");

function DemoPlayer({ index, change }: { index: number; change: (index: number) => void }) {
  const demo = aiDemos[index];
  const frame = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [visible, setVisible] = useState(false);
  const [reduced, setReduced] = useState(true);
  const [paused, setPaused] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    function updateMotion() {
      setReduced(motion.matches);
      setPaused(motion.matches);
    }
    let inView = false;
    function updateVisibility() {
      setVisible(inView && !document.hidden);
    }
    function updateFullscreen() {
      setFullscreen(document.fullscreenElement === frame.current);
    }
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.intersectionRatio >= 0.4;
      updateVisibility();
    }, { threshold: 0.4 });
    observer.observe(frame.current!);
    updateMotion();
    motion.addEventListener("change", updateMotion);
    document.addEventListener("visibilitychange", updateVisibility);
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", updateMotion);
      document.removeEventListener("visibilitychange", updateVisibility);
      document.removeEventListener("fullscreenchange", updateFullscreen);
    };
  }, []);

  useEffect(() => {
    const clip = video.current!;
    if (paused || !visible) return;
    let active = true;
    void clip.play().catch(() => {
      if (active) setPaused(true);
    });
    return () => {
      active = false;
      clip.pause();
    };
  }, [index, paused, visible]);

  function step(delta: number) {
    change((index + delta + aiDemos.length) % aiDemos.length);
  }

  function toggleFullscreen() {
    const clip = video.current as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
    if (fullscreen) void document.exitFullscreen();
    else if (frame.current?.requestFullscreen) void frame.current.requestFullscreen().catch(() => clip.webkitEnterFullscreen?.());
    else clip.webkitEnterFullscreen?.();
  }

  const toggle = () => setPaused(value => !value);
  const label = paused ? "Play AI demo" : "Pause AI demo";
  return (
    <div className="ai-player" ref={frame}>
      <div className="ai-screen"
        onTouchStart={event => {
          const point = event.touches[0];
          touch.current = event.touches.length === 1 ? { x: point.clientX, y: point.clientY } : null;
        }}
        onTouchCancel={() => { touch.current = null; }}
        onTouchEnd={event => {
          if (!touch.current) return;
          const dx = event.changedTouches[0].clientX - touch.current.x;
          const dy = event.changedTouches[0].clientY - touch.current.y;
          touch.current = null;
          if (Math.abs(dx) > Math.max(48, Math.abs(dy))) {
            event.preventDefault();
            step(dx < 0 ? 1 : -1);
          }
        }}>
        <video key={demo.id} ref={video} muted playsInline preload="none"
          onClick={toggle} aria-label={demo.description} poster={"/ai/" + demo.id + "-poster.webp"}
          onLoadStart={() => { setElapsed(0); setReady(false); }}
          onLoadedMetadata={() => setReady(true)}
          onTimeUpdate={event => setElapsed(event.currentTarget.currentTime)}
          onEnded={() => reduced || paused ? setPaused(true) : step(1)}>
          <source src={"/ai/" + demo.id + ".webm"} type="video/webm" />
          <source src={"/ai/" + demo.id + ".mp4"} type="video/mp4" />
        </video>
      </div>
      <div className="ai-controls">
        <button type="button" aria-label={label} onClick={toggle}>
          {paused ? <Play size={16} fill="currentColor" /> : <Pause size={16} fill="currentColor" />}
        </button>
        <input type="range" min={0} max={demo.seconds} step={0.1} value={elapsed} disabled={!ready}
          aria-label="Seek AI demo" aria-valuetext={clock(elapsed) + " of " + clock(demo.seconds)}
          onChange={event => {
            video.current!.currentTime = event.target.valueAsNumber;
            setElapsed(event.target.valueAsNumber);
          }} />
        <span className="text-xs tabular-nums">{clock(elapsed)} / {clock(demo.seconds)}</span>
        <button type="button" aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"} onClick={toggleFullscreen}>
          {fullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
        </button>
      </div>
    </div>
  );
}

export function AiShowcase() {
  const [index, setIndex] = useState(0);
  const [interactive, setInteractive] = useState(false);
  const stage = useRef<HTMLDivElement>(null);

  function switchMode() {
    setInteractive(value => !value);
    requestAnimationFrame(() => {
      stage.current?.scrollIntoView({ block: "nearest" });
      stage.current?.focus({ preventScroll: true });
    });
  }

  return (
    <section id="ai" aria-labelledby="ai-title" className="ai-section">
      <div className="ai-intro">
        <div>
          <p className="mb-3 flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <Sparkles size={16} aria-hidden="true" /> Built-in AI Chat
          </p>
          <h2 id="ai-title" className="section-title">Ask a question.<br />Get things done.</h2>
        </div>
        <p className="max-w-[45ch] text-pretty leading-relaxed text-muted-foreground">
          Type <code>ai</code> in Beam to ask your local or hosted model a question. Enable tools to work with plugins. You choose which plugins can share data and which edits to apply.
        </p>
      </div>
      <div ref={stage} tabIndex={-1} className="outline-none">
        {interactive ? (
          <div className="mx-auto max-w-xl"><ChatDemo /></div>
        ) : (
          <Tabs.Root value={aiDemos[index].id} onValueChange={id => setIndex(aiDemos.findIndex(demo => demo.id === id))} className="ai-stage">
            <div className="ai-chapters">
              <Tabs.List aria-label="AI Chat demos">
                {aiDemos.map(({ id, title }, i) => {
                  const Icon = icons[i];
                  return <Tabs.Trigger key={id} value={id}><Icon size={15} aria-hidden="true" />{title}</Tabs.Trigger>;
                })}
              </Tabs.List>
              {aiDemos.map(demo => (
                <Tabs.Content key={demo.id} value={demo.id} tabIndex={-1}>{demo.caption}</Tabs.Content>
              ))}
            </div>
            <DemoPlayer index={index} change={setIndex} />
          </Tabs.Root>
        )}
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm font-medium">
        <button type="button" onClick={switchMode} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-surface px-4 hover:bg-muted">
          {interactive ? <><ArrowLeft size={16} />Back to videos</> : <><MousePointerClick size={16} />Try it yourself</>}
        </button>
        <a href="/docs/ai-chat" className="inline-flex min-h-11 items-center gap-1 hover:underline underline-offset-4">
          Set up AI Chat <ArrowUpRight size={15} />
        </a>
      </div>
    </section>
  );
}
