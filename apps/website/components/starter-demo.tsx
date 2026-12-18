"use client";

import { useState } from "react";
import { CornerDownLeft, Search } from "lucide-react";

export function StarterDemo() {
  const [name, setName] = useState("Ada");
  const [upper, setUpper] = useState(false);
  const message = `Hello, ${name.trim() || "world"}!`;

  return (
    <figure>
      <div className="launcher-stage px-3 py-8 text-[#edf0f5] sm:p-10">
        <form className="w-full overflow-hidden rounded-2xl border border-white/15 bg-[#1c1e22] shadow-xl"
          onSubmit={event => { event.preventDefault(); setUpper(!upper); }}>
          <label className="flex items-center gap-2 border-b border-white/10 px-4 py-4 focus-within:bg-white/5">
            <Search size={16} className="text-white/60" aria-hidden="true" />
            <span>my-plugin</span>
            <input className="min-w-0 flex-1 outline-none focus-visible:underline focus-visible:underline-offset-4"
              aria-label="Name for the greeting" maxLength={40} placeholder="name" value={name}
              onChange={event => { setName(event.target.value); setUpper(false); }} />
          </label>
          <div className="px-5 py-8">
            <p className="text-sm text-white/65">Message</p>
            <output className="mt-2 block text-2xl font-medium tracking-tight wrap-anywhere">{upper ? message.toUpperCase() : message}</output>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-white/10 px-3 py-1.5 text-xs">
            <span className="pl-1 text-white/65">Greeting</span>
            <button type="submit" aria-pressed={upper} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 hover:bg-white/10">
              Toggle Uppercase <CornerDownLeft size={16} aria-hidden="true" />
            </button>
          </div>
        </form>
      </div>
      <figcaption className="mt-3 text-sm leading-6 text-muted-foreground">Try the starter here. Replace Ada with your name and press Enter. Clear the name to see the default greeting.</figcaption>
    </figure>
  );
}
