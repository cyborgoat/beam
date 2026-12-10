"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { AppWindow, ArrowLeft, ArrowRight, Command, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const groups = [
  { id: "apps", label: "Apps", icon: AppWindow, examples: [
    { title: "Open Calculator", description: "Type an app name and press Enter to launch it.", image: "/beam-search.png", alt: "Beam showing Calculator as an app result", keys: ["Enter"] },
    { title: "Jump to your calendar", description: "Switch to Apps to keep the results focused on applications.", image: "/examples/calendar.webp", alt: "Beam filtered to Apps with Calendar selected" },
  ] },
  { id: "files", label: "Files", icon: FolderOpen, examples: [
    { title: "Find a project brief", description: "Search for a filename in the folders you’ve added to Beam.", image: "/examples/brief.webp", alt: "Beam filtered to Files, showing a sample Project Brief PDF" },
    { title: "Open a project folder", description: "Search for a folder by name and open it in Finder or File Explorer.", image: "/examples/folder.webp", alt: "Beam showing a sample Website Launch folder" },
  ] },
  { id: "shortcuts", label: "Shortcuts", icon: Command, examples: [
    { title: "Open the selected result", description: "Move through matches with the arrow keys, then press Enter to open one.", image: "/beam-search.png", alt: "Beam showing the selected Calculator result and its Open action", keys: ["↑", "↓", "Enter"] },
    { title: "Reveal a result", description: "Open Actions with Command + K on Mac or Ctrl + K on Windows, then choose Reveal.", image: "/examples/reveal.webp", alt: "Beam’s Actions menu showing Reveal in Finder", keys: ["⌘ K", "Ctrl K"] },
  ] },
];

type Example = (typeof groups)[number]["examples"][number];

function ExampleRail({ id, label, examples }: { id: string; label: string; examples: Example[] }) {
  const track = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ previous: false, next: false });

  useEffect(() => {
    const list = track.current;
    if (!list) return;
    const measure = () => {
      setEdges({ previous: list.scrollLeft > 1, next: list.scrollLeft + list.clientWidth < list.scrollWidth - 1 });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    list.addEventListener("scroll", measure, { passive: true });
    measure();
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", measure);
    };
  }, []);

  function move(direction: -1 | 1) {
    const list = track.current;
    if (!list) return;
    const step = list.firstElementChild?.getBoundingClientRect().width ?? list.clientWidth;
    list.scrollBy({ left: direction * (step + 16) });
  }

  return (
    <>
      <div className="mt-4 flex justify-end gap-2 sm:-mt-[2.75rem]">
        <Button variant="outline" className="size-10 px-0 aria-disabled:opacity-40" aria-label={`Previous ${label.toLowerCase()} example`} aria-controls={id} aria-disabled={!edges.previous} onClick={() => { if (edges.previous) move(-1); }}><ArrowLeft aria-hidden="true" /></Button>
        <Button variant="outline" className="size-10 px-0 aria-disabled:opacity-40" aria-label={`Next ${label.toLowerCase()} example`} aria-controls={id} aria-disabled={!edges.next} onClick={() => { if (edges.next) move(1); }}><ArrowRight aria-hidden="true" /></Button>
      </div>
      <ul id={id} ref={track} aria-label={`${label} examples`} tabIndex={0} className="mt-3 grid snap-x snap-mandatory auto-cols-[88%] grid-flow-col gap-4 overflow-x-auto rounded-xl pb-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground motion-safe:scroll-smooth sm:auto-cols-[65%] lg:auto-cols-[56%]" onKeyDown={(event) => {
        if (event.target !== event.currentTarget || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault();
        move(event.key === "ArrowLeft" ? -1 : 1);
      }}>
        {examples.map((example) => (
          <li key={example.title} className="snap-start overflow-hidden rounded-xl border border-border bg-white">
            <div className="grid aspect-[2/1] place-items-center overflow-hidden border-b border-white/10 bg-neutral-950 px-3 sm:px-6">
              <Image src={example.image} alt={example.alt} width={1392} height={520} sizes="(max-width: 640px) 90vw, 47vw" className="h-auto max-h-full w-full object-contain" />
            </div>
            <div className="p-4 sm:p-5">
              <h3 className="font-semibold tracking-tight">{example.title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{example.description}</p>
              {example.keys && <div className="mt-3 flex flex-wrap gap-1.5">{example.keys.map((key) => <kbd key={key} className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs">{key}</kbd>)}</div>}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

export function Examples() {
  return (
    <Tabs defaultValue="apps" orientation="horizontal" className="min-w-0">
      <TabsList aria-label="Example category">
        {groups.map(({ id, label, icon: Icon }) => <TabsTrigger key={id} value={id}><Icon size={16} aria-hidden="true" />{label}</TabsTrigger>)}
      </TabsList>
      {groups.map(({ id, label, examples }) => (
        <TabsContent key={id} value={id} className="example-panel">
          <ExampleRail id={`examples-${id}`} label={label} examples={examples} />
        </TabsContent>
      ))}
    </Tabs>
  );
}
