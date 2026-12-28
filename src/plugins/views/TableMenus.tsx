import { $isTableNode, rootEditor$, TableNode, useCellValue } from "@mdxeditor/editor";
import { $getNodeByKey, HISTORY_PUSH_TAG, type NodeKey } from "lexical";
import { Trash2 } from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../../i18n";
import { MenuItem, OverflowMenu } from "../../ui/controls";

// Keep the menu outside MDXEditor's nested cell editors. Lexical owns each
// table's wrapper, so the menu follows the same node through edits and undo.
export default function TableMenus() {
  const editor = useCellValue(rootEditor$);
  const [tables, setTables] = useState<[NodeKey, HTMLElement][]>([]);
  useLayoutEffect(() => {
    if (!editor) return;
    const hosts = new Map<NodeKey, HTMLElement>();
    return editor.registerMutationListener(TableNode, changes => {
      let changed = false;
      for (const [key, change] of changes) {
        const host = change === "destroyed" ? null : editor.getElementByKey(key);
        if (host === hosts.get(key)) continue;
        if (host) hosts.set(key, host);
        else hosts.delete(key);
        changed = true;
      }
      if (changed) setTables([...hosts]);
    }, { skipInitialization: false });
  }, [editor]);

  if (!editor) return null;
  return tables.map(([key, host]) => createPortal(
    <div className="markdown-table-menu" contentEditable={false}>
      <OverflowMenu label={t("Table actions")}>
        <MenuItem className="danger" onClick={() => editor.update(() => {
          const table = $getNodeByKey(key);
          if (!$isTableNode(table)) return;
          table.selectNext();
          table.remove();
        }, { tag: HISTORY_PUSH_TAG })}>
          <Trash2 size={14}/> {t("Delete table")}
        </MenuItem>
      </OverflowMenu>
    </div>, host, key));
}
