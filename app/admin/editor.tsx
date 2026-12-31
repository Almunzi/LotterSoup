"use client";
import { useState, useCallback, useEffect, useRef } from "react";
import { Body } from "./body";
import { fileProblem, imageTypes } from "../../admin/publication";

type Copy = { title: string; excerpt: string; html: string };
type Props = Copy & {
  storageKey: string;
  id?: string;
  version?: string;
  published: boolean;
  imageIssue: boolean;
  hasBlock: boolean;
  blockAlt: string | null;
  template?: string;
  daily: boolean;
};

async function send(form: FormData) {
  const result = await fetch("/api/admin", {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(45000),
  });
  if (result.status === 413) throw Error("Choose a smaller photo or shorten the newsletter.");
  const response = await result.json();
  if (!result.ok) throw Error(response.error || "Unable to save. Try again.");
  return response;
}

export function NewsletterEditor(props: Props) {
  const { id, version, published, storageKey, imageIssue, hasBlock } = props;
  const [title, setTitle] = useState(props.title),
    [excerpt, setExcerpt] = useState(props.excerpt);
  const [initial, setInitial] = useState(props.html);
  const [html, setHtml] = useState(props.html);
  const [words, setWords] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [backup, setBackup] = useState<(Copy & { version?: string }) | null>(null);
  const [backupInfo, setBackupInfo] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoError, setPhotoError] = useState("");
  const [photoURL, setPhotoURL] = useState("");
  const [alt, setAlt] = useState("");
  const [remove, setRemove] = useState(false);
  const [preview, setPreview] = useState("");
  const [narrow, setNarrow] = useState(true);
  const dialog = useRef<HTMLDialogElement>(null);
  const fileField = useRef<HTMLInputElement>(null);
  const leaving = useRef(false);
  const back = id ? "/admin?preview=" + id : "/admin";
  const block = photo
    ? photoURL
    : hasBlock && !remove
      ? "/api/admin/" + id + "?block=1&v=" + encodeURIComponent(version || "")
      : "";
  const original = imageIssue ? <img className="proof" src={"/api/admin/" + id} alt={title} /> : null;
  const picture = block ? (
    <img className="proof" src={block} alt={photo ? alt : props.blockAlt || ""} />
  ) : null;

  const change = useCallback((value: string, init = false) => {
    setHtml(value);
    if (!init) setDirty(true);
    setWords(value.replace(/<[^>]+>|&nbsp;/gi, " ").match(/\S+/g)?.length || 0);
  }, []);
  useEffect(() => {
    change(props.html, true);
    try {
      const data = JSON.parse(sessionStorage.getItem(storageKey) || "null");
      if (data && [data.title, data.excerpt, data.html].every((x) => typeof x === "string")) setBackup(data);
    } catch {
      setBackupInfo("Tab recovery unavailable. Save drafts often.");
    }
  }, [storageKey, change, props.html]);
  useEffect(() => {
    if (!photo) {
      setPhotoURL("");
      return;
    }
    const url = URL.createObjectURL(photo);
    setPhotoURL(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  useEffect(() => {
    if (!dirty) return;
    function warn(e: BeforeUnloadEvent) {
      if (!leaving.current) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  // Keep only text in the current publisher's tab. Never autosave to a live issue.
  const persist = useCallback(() => {
    if (!dirty || backup || leaving.current) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ title, excerpt, html, version }));
      setBackupInfo("Text backed up in this tab. Reselect images after a refresh.");
    } catch {
      setBackupInfo("Tab recovery unavailable. Save drafts often.");
    }
  }, [dirty, backup, title, excerpt, html, version, storageKey]);
  useEffect(() => {
    const timer = window.setTimeout(persist, 200);
    window.addEventListener("pagehide", persist);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", persist);
    };
  }, [persist]);
  function clearBackup() {
    try {
      sessionStorage.removeItem(storageKey);
    } catch {}
    setBackup(null);
  }
  async function restore() {
    if (!backup) return;
    setPending(true);
    try {
      const form = new FormData();
      form.set("action", "restore");
      form.set("body", backup.html);
      const clean = await send(form);
      setTitle(backup.title);
      setExcerpt(backup.excerpt);
      setInitial(clean.html);
      change(clean.html);
      setBackup(null);
      setError("");
    } catch {
      setError("Couldn’t restore text. Check your connection and sign-in, then retry.");
    } finally {
      setPending(false);
    }
  }
  function cancel() {
    if (dirty && !confirm("Discard your unsaved changes in this tab?")) return;
    leaving.current = true;
    if (dirty) clearBackup();
    location.assign(back);
  }
  async function submit(mode: "review" | "save" | "copy") {
    if (pending || photoError) return;
    setError("");
    if (!title.trim()) {
      setError("Enter a newsletter title.");
      return;
    }
    if (photo && !alt.trim()) {
      setError("Describe your image before saving.");
      return;
    }
    const reviewing = mode === "review";
    const editing = id && mode !== "copy";
    if (editing && !version) {
      setError("Reload the issue to get its current version.");
      return;
    }
    const data = new FormData();
    data.set("body", html);
    if (reviewing) data.set("action", "review");
    else {
      data.set("action", editing ? "edit" : "write");
      if (editing && id && version) {
        data.set("id", id);
        data.set("version", version);
        data.set("published", published ? "1" : "0");
      }
      data.set("title", title);
      data.set("excerpt", excerpt);
      if (photo) {
        data.set("file", photo);
        data.set("alt", alt);
      }
      if (remove) data.set("remove", "1");
    }
    setPending(true);
    try {
      if (reviewing) {
        const clean = imageIssue ? "" : (await send(data)).html;
        setPreview(clean);
        dialog.current!.showModal();
        dialog.current!.scrollTop = 0;
        setPending(false);
        return;
      }
      const result = await send(data);
      leaving.current = true;
      clearBackup();
      location.replace("/admin?preview=" + result.id);
    } catch (e) {
      setError(
        e instanceof Error && e.name === "Error"
          ? e.message
          : "Connection interrupted. Your text is still here. Check Recent issues before retrying.",
      );
      setPending(false);
    }
  }

  return (
    <div className="writing">
      <div className="writerTop">
        <button type="button" className="back" onClick={cancel} disabled={pending}>
          ← {id ? "Back to preview" : "Publishing desk"}
        </button>
        <strong>{published ? "Editing live issue" : "Private draft"}</strong>
      </div>
      {published && (
        <p className="notice">
          Review your changes before updating. The original date stays the same and no new alert goes out.
        </p>
      )}
      {props.template && (
        <p className="notice">
          Based on <b>{props.template}</b>. Images were left out. Update the dates, text and numbers and add
          today’s photo.
        </p>
      )}
      {backup && (
        <div className="paper recovery">
          <h2>Unsaved text found</h2>
          <p>
            {version !== backup.version
              ? "The saved issue has changed. Copy the text below if needed, then open the latest version."
              : "Restore the text from this tab or continue with the saved version. Select any new image again."}
          </p>
          {version !== backup.version ? (
            <textarea
              readOnly
              rows={6}
              aria-label="Previous copy"
              value={[backup.title, backup.excerpt, backup.html].join("\n")}
            />
          ) : (
            <button type="button" className="button" onClick={restore} disabled={pending}>
              Restore text
            </button>
          )}
          <button
            type="button"
            className="back"
            disabled={pending}
            onClick={() => {
              if (confirm("Delete the unsaved text in this tab?")) clearBackup();
            }}
          >
            Discard backup
          </button>
          {error && <p role="alert">{error}</p>}
        </div>
      )}
      <form
        className="paper"
        onSubmit={(e) => {
          e.preventDefault();
          submit(published ? "review" : "save");
        }}
      >
        <fieldset disabled={pending || !!backup}>
          <label>
            Title <small>{title.length}/120</small>
            <input
              name="title"
              placeholder="Today’s lottery results"
              maxLength={120}
              required
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setDirty(true);
              }}
            />
          </label>
          <label>
            Summary <small>Optional · {excerpt.length}/300</small>
            <textarea
              name="excerpt"
              rows={2}
              placeholder="A short introduction for readers"
              maxLength={300}
              value={excerpt}
              onChange={(e) => {
                setExcerpt(e.target.value);
                setDirty(true);
              }}
            />
          </label>
          <div className="bodyLabel">
            <b>Newsletter body</b>
            {!imageIssue && (
              <small>
                {words} {words === 1 ? "word" : "words"}
              </small>
            )}
          </div>
          {imageIssue ? (
            <>
              <small>This is an image upload. You can change its title, summary and additional photo.</small>
              {original}
            </>
          ) : (
            <div
              ref={(node) => {
                if (node) node.inert = pending || !!backup;
              }}
            >
              <Body
                key={initial === props.html ? "original" : "restored"}
                initial={initial}
                daily={props.daily}
                onChange={change}
              />
            </div>
          )}
          <div className="imageBlock">
            <h3>
              Image block <small>Optional · Below the newsletter</small>
            </h3>
            {picture}
            <label className="drop">
              {photo ? photo.name : block ? "Replace image" : "Choose an image"}
              <small>JPG, PNG or WebP up to 4 MB</small>
              <input
                type="file"
                ref={fileField}
                accept={imageTypes.join(",")}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setError("");
                  const message = fileProblem(file, true);
                  if (message) {
                    e.target.value = "";
                    setPhotoError(message);
                    return;
                  }
                  setPhotoError("");
                  setPhoto(file);
                  setRemove(false);
                  setAlt("");
                  setDirty(true);
                }}
              />
            </label>
            {photoError && (
              <div role="alert">
                {photoError}{" "}
                <button type="button" className="back" onClick={() => setPhotoError("")}>
                  Cancel selection
                </button>
              </div>
            )}
            {photo && (
              <label>
                Image description
                <input
                  name="alt"
                  maxLength={200}
                  required
                  value={alt}
                  placeholder="Describe the image for screen readers"
                  onChange={(e) => setAlt(e.target.value)}
                />
              </label>
            )}
            {(photo || hasBlock) && (
              <button
                type="button"
                className="back"
                onClick={() => {
                  if (photo) {
                    setPhoto(null);
                    setPhotoError("");
                    fileField.current!.value = "";
                  } else setRemove(!remove);
                  setDirty(true);
                }}
              >
                {photo ? "Cancel new image" : remove ? "Undo removal" : "Remove image"}
              </button>
            )}
          </div>
          {!backup && error && (
            <div role="alert">
              {error}
              {id && !imageIssue && error.includes("another tab") && (
                <button type="button" className="back" onClick={() => submit("copy")}>
                  Save as new private draft without previous image
                </button>
              )}
            </div>
          )}
          <small>{pending ? "Working…" : backupInfo || "Your changes stay private until you save."}</small>
          <div className="writerActions">
            {!published && (
              <button
                disabled={!!photoError}
                type="button"
                className="button button-outline"
                onClick={() => submit("review")}
              >
                Preview
              </button>
            )}
            <button disabled={!!photoError} className="button">
              {published ? "Review changes" : "Save & preview →"}
            </button>
          </div>
        </fieldset>
      </form>
      <dialog className="paper readerPreview" aria-label="Newsletter preview" ref={dialog}>
        <div className="writerTop">
          <button className="back" onClick={() => dialog.current?.close()}>
            ← Keep editing
          </button>
          <button className="back" aria-pressed={narrow} onClick={() => setNarrow(!narrow)}>
            {narrow ? "Full width" : "Phone width"}
          </button>
        </div>
        <div className={narrow ? "review phone" : "review"}>
          <p className="section-label">{narrow ? "Phone preview" : "Wide preview"}</p>
          <h2>{title}</h2>
          <p>{excerpt}</p>
          {original || <article className="mailchimp-issue" dangerouslySetInnerHTML={{ __html: preview }} />}
          {picture}
        </div>
        <button
          className="button"
          onClick={() => {
            if (published && !confirm("Update this published issue immediately? No new alert will be sent."))
              return;
            dialog.current?.close();
            submit("save");
          }}
        >
          {published ? "Update published issue" : "Save private draft"}
        </button>
      </dialog>
    </div>
  );
}
