"use client";
import { memo, useState, useRef } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { format, blockStyle, extensions, paragraphState, changeStyle, clearFormatting } from "./formatting";

const prefix = '<section data-edition="rich">';
const starter =
  "<h2>Today’s highlights</h2><p></p><h2>Powerball</h2><p></p><h2>Mega Millions</h2><p></p><hr><h2>Community news</h2><p></p>";

type Props = { initial: string; daily: boolean; onChange: (html: string, init?: boolean) => void };

function icon(path: string) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="21"
      height="21"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.9"
    >
      <path d={path} />
    </svg>
  );
}

function Toolbar({ editor: e }: { editor: Editor }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState("");
  const current = e.getAttributes("link").href || "";
  const { empty } = e.state.selection;
  const { style, isCentered } = paragraphState(e);
  function link() {
    setProblem("");
    input.current!.value = current;
    dialog.current!.showModal();
    input.current!.select();
  }
  function applyLink() {
    const raw = input.current!.value.trim();
    let url;
    try {
      url = new URL(raw);
      if (!/^https:\/\//i.test(raw) || url.protocol !== "https:" || url.username || url.password)
        throw Error();
    } catch {
      setProblem("Enter a full address starting with https://");
      input.current!.focus();
      return;
    }
    dialog.current!.close();
    const action = format(e);
    if (empty && !current) {
      action
        .insertContent({ type: "text", text: url.href, marks: [{ type: "link", attrs: { href: url.href } }] })
        .unsetLink()
        .run();
    } else action.extendMarkRange("link").setLink({ href: url.href }).run();
  }
  function tool(label: string, symbol: React.ReactNode, run: () => void, active?: boolean, disabled = false) {
    return (
      <button
        type="button"
        aria-label={label}
        title={label}
        disabled={disabled}
        aria-pressed={active}
        onPointerDown={(ev) => ev.preventDefault()}
        onClick={run}
      >
        {symbol}
      </button>
    );
  }
  return (
    <>
      <div className="formatBar" role="group" aria-label="Text formatting">
        <select
          aria-label="Paragraph style"
          value={style}
          onChange={(event) => changeStyle(e, Number(event.target.value))}
        >
          <option value="" disabled hidden>
            Mixed
          </option>
          <option value="0">Normal</option>
          <option value="2">Heading</option>
          <option value="3">Subhead</option>
        </select>
        {tool("Bold", <b>B</b>, () => format(e).toggleBold().run(), e.isActive("bold"))}
        {tool("Italic", <i>I</i>, () => format(e).toggleItalic().run(), e.isActive("italic"))}
        {tool("Underline", <u>U</u>, () => format(e).toggleUnderline().run(), e.isActive("underline"))}
        {tool(
          "Add or change link",
          icon("M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2"),
          link,
          e.isActive("link"),
        )}
        {tool("Clear formatting", <span>Clear</span>, () => clearFormatting(e))}
        {tool(
          "Undo",
          icon("M9 5 3 11l6 6M3 11h12a6 6 0 0 1 6 6v2"),
          () => e.chain().focus().undo().run(),
          undefined,
          !e.can().undo(),
        )}
        {tool(
          "Redo",
          icon("m15 5 6 6-6 6M21 11H9a6 6 0 0 0-6 6v2"),
          () => e.chain().focus().redo().run(),
          undefined,
          !e.can().redo(),
        )}
        {tool(
          "Bulleted list",
          icon("M8 5h13M8 12h13M8 19h13M3 5h.6M3 12h.6M3 19h.6"),
          () => format(e).command(blockStyle(0)).toggleBulletList().run(),
          e.isActive("bulletList"),
        )}
        {tool(
          "Numbered list",
          icon("M10 7h11M10 17h11M3 5l1.5-1v6M3 10h3M2 15a2 2 0 1 1 4 1l-4 4h4"),
          () => format(e).command(blockStyle(0)).toggleOrderedList().run(),
          e.isActive("orderedList"),
        )}
        {tool(
          "Center text",
          icon("M3 5h18M7 10h10M3 15h18M7 20h10"),
          () => (isCentered ? format(e).unsetTextAlign().run() : format(e).setTextAlign("center").run()),
          isCentered,
        )}
        {tool(
          "Quote",
          icon("M4 13c0-4 2-6 6-7M4 13h6v6H4zM14 13c0-4 2-6 6-7M14 13h6v6h-6z"),
          () => format(e).toggleBlockquote().run(),
          e.isActive("blockquote"),
        )}
        {tool(
          "Insert divider",
          icon("M3 12h18M12 3v5m-3-3 3 3 3-3M12 21v-5m-3 3 3-3 3 3"),
          () => format(e).setHorizontalRule().run(),
          undefined,
          !empty || !e.can().setHorizontalRule(),
        )}
      </div>
      <dialog ref={dialog} className="paper linkEditor" aria-label="Edit link">
        <label>
          Link address
          <input
            type="text"
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            ref={input}
            placeholder="https://example.com"
            aria-invalid={!!problem}
            onChange={() => setProblem("")}
            onKeyDown={(ev) => {
              if (ev.key === "Enter") {
                ev.preventDefault();
                applyLink();
              }
            }}
          />
        </label>
        {problem && <p role="alert">{problem}</p>}
        <button type="button" className="button" onClick={applyLink}>
          {current ? "Update link" : "Add link"}
        </button>
        <div className="writerTop">
          <button type="button" className="back" onClick={() => dialog.current!.close()}>
            Cancel
          </button>
          {current && (
            <button
              type="button"
              className="back"
              onClick={() => {
                dialog.current!.close();
                format(e).extendMarkRange("link").unsetLink().run();
              }}
            >
              Remove link
            </button>
          )}
        </div>
      </dialog>
    </>
  );
}
function RichBody({ initial, daily, onChange }: Props) {
  const [imageHint, setImageHint] = useState(false);
  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    extensions,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-label": "Newsletter body",
        "aria-multiline": "true",
        "aria-describedby": "formatHint",
        spellcheck: "true",
      },
      handlePaste: (_, event) => {
        if (!event.clipboardData?.files.length) return false;
        setImageHint(true);
        return true;
      },
      handleDrop: (_, event) => {
        if (!event.dataTransfer?.files.length) return false;
        setImageHint(true);
        return true;
      },
    },
    content: initial ? initial.slice(prefix.length, -"</section>".length) : daily ? starter : "",
    onCreate: ({ editor }) => {
      if (!initial && daily) editor.commands.setTextSelection(editor.state.doc.firstChild!.nodeSize + 1);
      onChange(prefix + editor.getHTML() + "</section>", true);
    },
    onUpdate: ({ editor }) => onChange(prefix + editor.getHTML() + "</section>"),
  });
  return (
    <>
      <small id="formatHint">
        Select text to format it. To change a whole paragraph, tap inside it and choose a style.
      </small>
      <div className="bodyFrame">
        {editor ? <Toolbar editor={editor} /> : <p role="status">Opening editor…</p>}
        {imageHint && (
          <p className="imageHint" role="status">
            Use the image block below to add your photo.
          </p>
        )}
        <EditorContent className="mailchimp-issue" editor={editor} />
      </div>
    </>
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
