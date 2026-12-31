const { test } = require("node:test");
const assert = require("node:assert/strict");
require("./register-ts.cjs");
const { Editor } = require("@tiptap/react");
const {
  extensions,
  format,
  changeStyle,
  clearFormatting,
  blockStyle,
  paragraphState,
} = require("../app/admin/formatting.ts");
const { fileProblem } = require("../admin/publication.ts");

function open(t, ...paragraphs) {
  const editor = new Editor({
    element: null,
    extensions,
    content: {
      type: "doc",
      content: paragraphs.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })),
    },
  });
  t.after(() => editor.destroy());
  editor.commands.selectAll();
  return editor;
}
test("Select All retains centering and emphasis through headings, lists and quotes", (t) => {
  const e = open(t, "Numbers");
  format(e).toggleBold().run();
  format(e).setTextAlign("center").run();
  changeStyle(e, 2);
  assert.deepEqual(paragraphState(e), { style: "2", isCentered: true });
  format(e).command(blockStyle(0)).toggleBulletList().run();
  assert.equal(e.state.doc.childCount, 1);
  assert.equal(e.state.doc.firstChild.childCount, 1);
  e.commands.selectAll();
  assert.deepEqual(paragraphState(e), { style: "0", isCentered: true });
  changeStyle(e, 3);
  assert.equal(e.state.doc.firstChild.type.name, "heading");
  assert.equal(e.state.doc.firstChild.firstChild.marks[0].type.name, "bold");
  format(e).toggleBlockquote().run();
  assert.equal(e.state.doc.firstChild.type.name, "blockquote");
  e.commands.selectAll();
  format(e).toggleBlockquote().run();
  assert.equal(e.state.doc.firstChild.type.name, "heading");
});
test("changing several paragraphs retains each alignment", (t) => {
  const e = open(t, "One", "Two");
  e.commands.setTextSelection(2);
  format(e).setTextAlign("center").run();
  e.commands.selectAll();
  changeStyle(e, 2);
  assert.equal(e.state.doc.child(0).attrs.textAlign, "center");
  assert.equal(e.state.doc.child(1).attrs.textAlign, null);
  assert.equal(e.state.doc.child(1).attrs.level, 2);
});
test("clear resets typing marks without deleting earlier bold text", (t) => {
  const e = open(t, "First");
  format(e).toggleBold().run();
  e.commands.setTextSelection(6);
  clearFormatting(e);
  e.view.dispatch(e.state.tr.insertText(" plain"));
  const para = e.state.doc.firstChild;
  assert.equal(para.child(0).marks[0].type.name, "bold");
  assert.equal(para.child(1).marks.length, 0);
});
test("partial clear leaves the rest of the heading intact", (t) => {
  const e = open(t, "Text");
  format(e).toggleItalic().run();
  changeStyle(e, 2);
  e.commands.setTextSelection({ from: 1, to: 3 });
  clearFormatting(e);
  const heading = e.state.doc.firstChild;
  assert.equal(heading.type.name, "heading");
  assert.equal(heading.child(0).marks.length, 0);
  assert.equal(heading.child(1).marks[0].type.name, "italic");
});
test("the upload form and editor enforce the same file limits", () => {
  const file = new File(["a".repeat(500001)], "news.html", { type: "text/html" });
  assert.match(fileProblem(file, false), /500 KB/);
  assert.match(fileProblem(file, true), /JPG/);
  assert.equal(fileProblem(new File(["a"], "news.html"), false), "");
  assert.match(fileProblem(new File([], "empty.png", { type: "image/png" }), true), /empty/);
});
