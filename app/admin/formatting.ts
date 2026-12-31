import type { Editor, Command } from "@tiptap/react";
import { AllSelection, TextSelection } from "@tiptap/pm/state";
import { closeHistory } from "@tiptap/pm/history";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";

export const extensions = [
  StarterKit.configure({
    heading: { levels: [2, 3] },
    trailingNode: false,
    strike: false,
    code: false,
    codeBlock: false,
    link: {
      openOnClick: false,
      autolink: false,
      linkOnPaste: false,
      protocols: [],
      isAllowedUri: (url) => /^https:\/\/[^\s]+$/i.test(url),
    },
    orderedList: { keepAttributes: false },
  }),
  TextAlign.configure({ types: ["heading", "paragraph"], alignments: ["left", "center"] }),
];
// Isolate each formatting change so one Undo reverses one toolbar action.
export function format(editor: Editor) {
  return editor
    .chain()
    .focus()
    .command(({ tr }) => {
      closeHistory(tr);
      // Block commands need endpoints inside text, including after Select All.
      if (tr.selection instanceof AllSelection) {
        tr.setSelection(TextSelection.between(tr.selection.$from, tr.selection.$to));
      }
      return true;
    });
}

// A selection may span several blocks, each with its own alignment.
export function blockStyle(level: number): Command {
  return ({ tr, editor }) => {
    const { from, to } = tr.selection;
    const { heading, paragraph } = editor.schema.nodes;
    tr.setBlockType(from, to, level ? heading : paragraph, (node) => ({
      level,
      textAlign: node.attrs.textAlign,
    }));
    return true;
  };
}

export function paragraphState(e: Editor) {
  const { $from, $to } = e.state.selection;
  const styles = new Set<number>();
  let centered = true;
  e.state.doc.nodesBetween($from.pos, $to.pos, (node) => {
    if (!node.isTextblock) return;
    styles.add(node.attrs.level || 0);
    if (node.attrs.textAlign !== "center") centered = false;
    return false;
  });
  const style = styles.size === 1 ? String([...styles][0]) : "";
  const isCentered = styles.size > 0 && centered;

  return { style, isCentered };
}
export function changeStyle(e: Editor, level: number) {
  const action = format(e);
  if (level)
    action.command(
      ({ commands, can }) => !can().liftListItem("listItem") || commands.liftListItem("listItem"),
    );
  action.command(blockStyle(level)).run();
}
export function clearFormatting(e: Editor) {
  const { empty, $from, $to } = e.state.selection;
  const action = format(e).unsetAllMarks();
  if (empty || ($from.parentOffset === 0 && $to.parentOffset === $to.parent.content.size) || !$from.depth)
    action.clearNodes();
  // unsetAllMarks only affects selected content. Reset the typing state too.
  action
    .command(({ tr }) => {
      if (tr.selection.empty) tr.setStoredMarks([]);
      return true;
    })
    .run();
}
