import { Fragment } from "react";
import { mac } from "./preferences-client";

export function ShortcutKeys({ keys }: { keys: string[] }) {
  return (
    <span className="kbd-group">
      {keys.map((key, index) => (
        <Fragment key={`${key}-${index}`}>
          {!mac && index > 0 && <span className="kbd-sep" aria-hidden="true">+</span>}
          <kbd className="kbd kbd-sm">{key}</kbd>
        </Fragment>
      ))}
    </span>
  );
}
