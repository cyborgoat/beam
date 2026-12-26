import type { GridItem, GridView } from "@beam/plugin-sdk";
import { Fragment, useEffect, useRef, useState } from "react";
import { PluginIcon } from "../../PluginIcon";
import type { Run } from "../components/ViewTools";

type Thumbnail = (id: string) => Promise<string> | undefined;

function Artwork({ item, thumbnail }: { item: GridItem; thumbnail: Thumbnail }) {
  const [image, setImage] = useState<string>();
  const target = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const fileId = item.imageFileId;
    if (!fileId) return;
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void thumbnail(fileId)?.then(url => { if (active) setImage(url); }).catch(() => {});
    });
    observer.observe(target.current!);
    return () => { active = false; observer.disconnect(); };
  }, [item.imageFileId, thumbnail]);
  return <span ref={target} className="ext-art" aria-hidden="true" style={{ background: item.swatch }}>
    {image ? <img alt="" src={image} /> : item.emoji ?? (!item.swatch && <PluginIcon icon={item.leading?.icon ?? "image"} />)}
  </span>;
}

export default function GridBody({ view, selectedIndex, select, run, thumbnail }: {
  view: GridView; selectedIndex: number; select: (id: string) => void; run: Run; thumbnail: Thumbnail;
}) {
  let cursor = 0;
  return <div className="ext-scroll ext-grid" data-compact={view.compact || undefined} style={{ gridTemplateColumns: `repeat(${view.columns}, minmax(0,1fr))` }}>
    {view.sections.map(section => <Fragment key={section.id}>
      <strong className="ext-section-label">{section.title}</strong>
      {section.items.map(item => {
        const index = cursor++;
        return <button key={item.id} data-list-id={item.id} id={"beam-ext-option-" + index} aria-current={selectedIndex === index}
          tabIndex={-1} title={item.title} onClick={() => {
            if (!view.compact) return select(item.id);
            const action = item.openAction ?? item.primaryAction ?? item.actions?.[0];
            if (action) run(action, item.id);
          }}
          onDoubleClick={view.compact ? undefined : () => {
            const action = item.openAction ?? item.primaryAction ?? item.actions?.[0];
            if (action) run(action, item.id);
          }}>
          <Artwork key={item.imageFileId} item={item} thumbnail={thumbnail} /><span>{item.title}</span>
        </button>;
      })}
    </Fragment>)}
  </div>;
}
