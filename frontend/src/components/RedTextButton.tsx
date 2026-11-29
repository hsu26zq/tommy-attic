"use client";
import { useActiveStyles, useBlockNoteEditor, useComponentsContext } from "@blocknote/react";

// The only text colour: red. Click to make the selection red, click again to take it off.
export default function RedTextButton() {
  const Components = useComponentsContext()!;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const editor = useBlockNoteEditor<any, any, any>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const styles = useActiveStyles(editor) as any;
  const on = styles.textColor === "red";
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
