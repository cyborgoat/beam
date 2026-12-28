import { Dialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { useState } from "react";
import { t } from "../../i18n.ts";

export function FilePreview({ file, close }: { file: { name: string; text: string } | { name: string; width: number; height: number; dataUrl: string }; close: () => void }) {
  const [actualSize, setActualSize] = useState(false);
  const image = !("text" in file);
  return <Dialog.Root open onOpenChange={open => { if (!open) close(); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="ui-dialog-overlay" />
      <Dialog.Popup className="ui-dialog ext-file-preview" data-image={image || undefined}>
        <Dialog.Title><span dir="auto">{file.name}</span>
          {image && <small>{file.width} × {file.height}</small>}
        </Dialog.Title>
        <Dialog.Close className="icon-button" aria-label={t("Close preview")}><X size={16}/></Dialog.Close>
        {image
          ? <div className="ext-image-viewport" tabIndex={actualSize ? 0 : -1}>
              <button type="button" aria-label={actualSize ? t("Fit image to window") : t("Show actual size")}
                data-zoom={actualSize || undefined} onClick={() => setActualSize(!actualSize)}>
                <img src={file.dataUrl} alt={file.name} draggable={false}/>
              </button>
            </div>
          : <pre tabIndex={0} dir="auto">{file.text || t("Empty file")}</pre>}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
