"use client";
import { memo, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";

const prefix = '<section data-edition="rich">';
const starter =
  "<h2>Today’s highlights</h2><p></p><h2>Powerball</h2><p></p><h2>Mega Millions</h2><p></p><hr><h2>Community news</h2><p></p>";

type Props = { initial: string; daily: boolean; onChange: (html: string, init?: boolean) => void };
function Toolbar({ editor: e }: { editor: Editor }) {
  const [problem, setProblem] = useState("");
  const chain = () => e.chain().focus();
  function link() {
    setProblem("");
    const current = e.getAttributes("link").href || "";
    const value = window
      .prompt("Enter an HTTPS link. Leave blank to remove it.", current || "https://")
      ?.trim();
    if (value === undefined) return;
    if (!value) {
      chain().extendMarkRange("link").unsetLink().run();
      return;
    }
    let url;
    try {
      url = new URL(value);
      if (url.protocol !== "https:" || url.username || url.password) throw Error();
    } catch {
      setProblem("Use a complete address beginning with https://");
      return;
    }
    if (e.state.selection.empty && !current) {
      chain()
        .insertContent({ type: "text", text: url.href, marks: [{ type: "link", attrs: { href: url.href } }] })
        .run();
    } else chain().extendMarkRange("link").setLink({ href: url.href }).run();
  }
  function tool(label: string, symbol: React.ReactNode, run: () => void, active?: boolean, disabled = false) {
    return (
      <button
        type="button"
        aria-label={label}
        title={label}
        disabled={disabled}
        aria-pressed={active}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          setProblem("");
          run();
        }}
      >
        {symbol}
      </button>
    );
  }
  return (
    <>
      <div className="formatBar" role="group" aria-label="Text formatting">
        {tool("Undo", "↶", () => chain().undo().run(), undefined, !e.can().undo())}
        {tool("Redo", "↷", () => chain().redo().run(), undefined, !e.can().redo())}
        {tool("Bold", <b>B</b>, () => chain().toggleBold().run(), e.isActive("bold"))}
        {tool("Italic", <i>I</i>, () => chain().toggleItalic().run(), e.isActive("italic"))}
        {tool("Underline", <u>U</u>, () => chain().toggleUnderline().run(), e.isActive("underline"))}
        {tool(
          "Heading",
          "H2",
          () => chain().toggleHeading({ level: 2 }).run(),
          e.isActive("heading", { level: 2 }),
        )}
        {tool(
          "Subheading",
          "H3",
          () => chain().toggleHeading({ level: 3 }).run(),
          e.isActive("heading", { level: 3 }),
        )}
        {tool("Bulleted list", "• List", () => chain().toggleBulletList().run(), e.isActive("bulletList"))}
        {tool("Numbered list", "1. List", () => chain().toggleOrderedList().run(), e.isActive("orderedList"))}
        {tool(
          "Center text",
          "Center",
          () => chain().toggleTextAlign("center").run(),
          e.isActive({ textAlign: "center" }),
        )}
        {tool("Quote", "Quote", () => chain().toggleBlockquote().run(), e.isActive("blockquote"))}
        {tool("Add or change link", "Link", link, e.isActive("link"))}
        {tool("Insert divider", "Divider", () => chain().setHorizontalRule().run())}
        {tool("Clear formatting", "Clear", () => chain().unsetAllMarks().clearNodes().unsetTextAlign().run())}
      </div>
      {problem && <p role="alert">{problem}</p>}
    </>
  );
}
function RichBody({ initial, daily, onChange }: Props) {
  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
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
    ],
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-label": "Newsletter body",
        "aria-multiline": "true",
        spellcheck: "true",
      },
      handlePaste: (_, event) => !!event.clipboardData?.files.length,
      handleDrop: (_, event) => !!event.dataTransfer?.files.length,
    },
    content: initial ? initial.slice(prefix.length, -"</section>".length) : daily ? starter : "",
    onCreate: ({ editor }) => onChange(prefix + editor.getHTML() + "</section>", true),
    onUpdate: ({ editor }) => onChange(prefix + editor.getHTML() + "</section>"),
  });
  return (
    <div className="bodyFrame">
      {editor ? <Toolbar editor={editor} /> : <p role="status">Opening editor…</p>}
      <EditorContent className="mailchimp-issue" editor={editor} />
    </div>
  );
}

// Email tables and inline styles do not round-trip through a rich text schema.
// Leave the layout intact and only accept plain text into imported documents.
export const Body = memo(function Body(props: Props) {
  if (!props.initial || (props.initial.startsWith(prefix) && props.initial.endsWith("</section>")))
    return <RichBody {...props} />;
  return (
    <>
      <small>
        Imported layout · Tap the text to edit it in place. Paste plain text only. Check the layout before
        saving.
      </small>
      <div
        className="mailchimp-issue imported"
        role="textbox"
        aria-multiline="true"
        aria-label="Newsletter body"
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        onClick={(e) => {
          if ((e.target as Element).closest("a")) e.preventDefault();
        }}
        onDrop={(e) => e.preventDefault()}
        onDragStart={(e) => e.preventDefault()}
        onPaste={(e) => {
          if (e.currentTarget.contentEditable !== "plaintext-only" || e.clipboardData.files.length)
            e.preventDefault();
        }}
        onInput={(e) => props.onChange(e.currentTarget.innerHTML)}
        dangerouslySetInnerHTML={{ __html: props.initial }}
      />
    </>
  );
});
