import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";

// Inside a code block, like a code editor:
//  - auto-closing brackets and quotes: ( [ { " ' ` add their closing partner, cursor in between;
//    typing the closer when it's already next just steps over it; Backspace between an empty pair removes both;
//    with text selected, the pair wraps the selection
//  - auto-indent: Enter keeps the line's indent; after ( [ { it indents one more step,
//    and if the closer is right after the cursor it moves to its own line below
const PAIRS: Record<string, string> = { "(": ")", "[": "]", "{": "}", '"': '"', "'": "'", "`": "`" };
const CLOSERS = new Set([")", "]", "}"]);
const INDENT = "  ";

export function attachCodeAssist(getView: () => EditorView | undefined): () => void {
  const onKey = (e: KeyboardEvent) => {
    const view = getView();
    if (!view || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const { state } = view;
    const sel = state.selection;
    const $from = sel.$from;
    if ($from.parent.type.name !== "codeBlock" || $from.parent !== sel.$to.parent) return;
    const text = $from.parent.textContent;
    const at = $from.parentOffset;
    const before = text[at - 1] ?? "";
    const after = text[sel.$to.parentOffset] ?? "";
    // ours: the editor must not also act on this key
    const handled = () => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const put = (insert: string, cursorFromStart: number) => {
      handled();
      const tr = state.tr.insertText(insert, sel.from, sel.to);
      tr.setSelection(TextSelection.create(tr.doc, sel.from + cursorFromStart));
      view.dispatch(tr.scrollIntoView());
    };

    // stepping over a closer that's already there
    if (sel.empty && (CLOSERS.has(e.key) || (e.key in PAIRS && PAIRS[e.key] === e.key)) && after === e.key) {
      handled();
      view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, sel.from + 1)));
      return;
    }
    if (e.key in PAIRS) {
      const close = PAIRS[e.key];
      if (!sel.empty) {
        const inner = state.doc.textBetween(sel.from, sel.to);
        handled();
        const tr = state.tr.insertText(e.key + inner + close, sel.from, sel.to);
        tr.setSelection(TextSelection.create(tr.doc, sel.from + 1, sel.from + 1 + inner.length));
        view.dispatch(tr);
        return;
      }
      const quote = close === e.key;
      if (quote && /[\p{L}\p{N}_]/u.test(before)) return; // don't, it's — an apostrophe, not a string
      if (/[\p{L}\p{N}_]/u.test(after)) return; // right before a word: just the one character
      return put(e.key + close, 1);
    }
    if (e.key === "Backspace" && sel.empty && before in PAIRS && PAIRS[before] === after) {
      handled();
      view.dispatch(state.tr.delete(sel.from - 1, sel.from + 1));
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      const lineStart = text.lastIndexOf("\n", at - 1) + 1;
      const line = text.slice(lineStart, at);
      const indent = line.match(/^[ \t]*/)![0];
      // an empty last line: leave Enter to the editor (it steps out of the code block)
      if (!line.trim() && at === text.length && text.slice(0, lineStart).endsWith("\n")) return;
      if ("([{".includes(before) && before) {
        const deeper = indent + INDENT;
        if (after === PAIRS[before]) return put(`\n${deeper}\n${indent}`, 1 + deeper.length);
        return put(`\n${deeper}`, 1 + deeper.length);
      }
      return put(`\n${indent}`, 1 + indent.length);
    }
  };
  const target = () => getView()?.dom;
  let el: HTMLElement | undefined;
  // the editor's element can appear a moment after mount
  const attach = () => {
    el = target() as HTMLElement | undefined;
    el?.addEventListener("keydown", onKey, true);
    return !!el;
  };
  let timer: number | undefined;
  if (!attach()) timer = window.setInterval(() => attach() && window.clearInterval(timer), 200);
  return () => {
    window.clearInterval(timer);
    el?.removeEventListener("keydown", onKey, true);
  };
}
