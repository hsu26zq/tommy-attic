"use client";
import { useActiveStyles, useBlockNoteEditor, useComponentsContext } from "@blocknote/react";

// The only text colour: red. Click to make the selection red, click again to take it off.
export default function RedTextButton() {
  const Components = useComponentsContext()!;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const editor = useBlockNoteEditor<any, any, any>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const styles = useActiveStyles(editor) as any;
  // with table cells selected the editor doesn't report the colour, so look at the selected text itself
  const on = styles.textColor === "red" || allSelectedRed(editor);
  return (
    <Components.FormattingToolbar.Button
      className="bn-button red-text-btn"
      mainTooltip={on ? "Remove red" : "Red text"}
      label="Red text"
      isSelected={on}
      icon={<span className="red-a">A</span>}
      onClick={() => {
        editor.focus();
        if (on) editor.removeStyles({ textColor: "red" });
        else editor.addStyles({ textColor: "red" });
      }}
    />
  );
}

// true when every piece of selected text (across all selected table cells too) is red
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function allSelectedRed(editor: any): boolean {
  try {
    const state = editor.prosemirrorView.state;
    const sel = state.selection;
    if (sel.empty) return false;
    let any = false;
    let all = true;
    for (const r of sel.ranges) {
      state.doc.nodesBetween(r.$from.pos, r.$to.pos, (node: { isText: boolean; marks: { type: { name: string }; attrs: { stringValue?: string } }[] }) => {
        if (!node.isText) return;
        any = true;
        if (!node.marks.some((m) => m.type.name === "textColor" && m.attrs.stringValue === "red")) all = false;
      });
    }
    return any && all;
  } catch {
    return false;
  }
}
