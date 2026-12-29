import { Dialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { useState } from "react";
import { t } from "../../i18n.ts";

export function FilePreview({ file, close }: { file: { name: string; text: string } | { name: string; width: number; height: number; dataUrl: string }; close: () => void }) {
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
          ? <ImageViewport name={file.name} dataUrl={file.dataUrl} />
          : <pre tabIndex={0} dir="auto">{file.text || t("Empty file")}</pre>}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}

export function ImageViewport({ name, dataUrl, onSize, onError }: {
  name: string; dataUrl: string; onSize?(size: string): void; onError?(): void;
}) {
  const [actualSize, setActualSize] = useState(false);
  return <div className="ext-image-viewport" tabIndex={actualSize ? 0 : -1}>
    <button type="button" aria-label={actualSize ? t("Fit image to window") : t("Show actual size")}
      data-zoom={actualSize || undefined} onClick={() => setActualSize(!actualSize)}>
      <img src={dataUrl} alt={name} draggable={false} onError={onError}
        onLoad={({ currentTarget }) => onSize?.(currentTarget.naturalWidth + " × " + currentTarget.naturalHeight)}/>
    </button>
  </div>;
}
