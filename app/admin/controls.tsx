"use client";
import { useState } from "react";
import { fileProblem, imageTypes } from "../../admin/publication";

function usePost() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function post(form: FormData, done?: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(45000),
      });
      const result = res.status === 413 ? { error: "Choose a smaller file." } : await res.json();
      if (!res.ok) {
        setError(result.error || "Unable to save. Check the form and try again.");
        setBusy(false);
        return;
      }
      location.assign(done ? "/admin?done=" + done : "/admin?preview=" + result.id);
    } catch {
      setError("Connection lost. Refresh and check recent issues before retrying.");
      setBusy(false);
    }
  }
  return { busy, post, error };
}

function FileField({
  imageOnly = false,
  onSelect,
}: {
  imageOnly?: boolean;
  onSelect?: (selected: boolean) => void;
}) {
  const [invalid, setInvalid] = useState("");
  const [filename, setFilename] = useState("");
  return (
    <label className="drop">
      {filename || (imageOnly ? "Choose an image" : "Choose a newsletter file")}
      <small>{!imageOnly && "HTML up to 500 KB or "}JPG, PNG or WebP up to 4&nbsp;MB</small>
      <input
        name="file"
        type="file"
        required
        accept={(imageOnly ? "" : ".html,.htm,") + imageTypes.join(",")}
        onChange={(e) => {
          const file = e.target.files?.[0];
          setFilename(file?.name || "");
          onSelect?.(!!file);
          const message = file ? fileProblem(file, imageOnly) : "";
          setInvalid(message);
          e.target.setCustomValidity(message);
        }}
      />
      {invalid && <small role="alert">{invalid}</small>}
    </label>
  );
}

export function Composer() {
  const { busy, error, post } = usePost();
  return (
    <section className="paper">
      <h2>Upload a file</h2>
      <small>
        Already have an HTML file or a finished image? Upload it here. Use Write newsletter for full
        formatting.
      </small>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          post(new FormData(e.currentTarget));
        }}
      >
        <input type="hidden" name="action" value="draft" />
        <label>
          Title
          <input name="title" placeholder="Today’s lottery results" required maxLength={120} />
        </label>
        <label>
          Summary (optional)
          <textarea rows={3} name="excerpt" maxLength={300} />
        </label>
        <FileField />
        {error && <p role="alert">{error}</p>}
        <button className="button" disabled={busy}>
          {busy ? "Saving…" : "Save & preview →"}
        </button>
        <small>Only publishers can see drafts.</small>
      </form>
    </section>
  );
}

export function DraftControls({ id, version, hasImage }: { id: string; version: string; hasImage: boolean }) {
  const { busy, error, post } = usePost();
  const [selected, setSelected] = useState(false);
  function submit(action: "image" | "remove" | "discard" | "publish", form = new FormData()) {
    if (action === "remove" && !confirm("Remove this image from the draft?")) return;
    if (action === "publish" && !confirm("Publish this newsletter to subscribers now?")) return;
    if (action === "discard" && !confirm("Discard this draft and its images?")) return;
    form.set("action", action);
    form.set("id", id);
    form.set("version", version);
    post(form, action === "publish" ? "published" : action === "discard" ? "discard" : undefined);
  }
  return (
    <>
      <div className="imageBlock">
        <h3>
          Image block <small>Optional</small>
        </h3>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit("image", new FormData(e.currentTarget));
          }}
        >
          <FileField imageOnly onSelect={setSelected} />
          {selected && (
            <>
              <label>
                Image description
                <input
                  required
                  maxLength={200}
                  name="alt"
                  placeholder="Describe the image for screen readers"
                />
              </label>
              <button className="button button-outline" disabled={busy}>
                Save image & preview
              </button>
              <button type="reset" className="back" disabled={busy} onClick={() => location.reload()}>
                Cancel image change
              </button>
            </>
          )}
        </form>
        {hasImage && !selected && (
          <button className="back" disabled={busy} onClick={() => submit("remove")}>
            Remove image
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <p>
        Publishing makes this issue available immediately. Only the first publication each day sends an alert
        (Eastern time).
      </p>
      <div className="deskActions">
        <button className="button" disabled={busy || selected} onClick={() => submit("publish")}>
          Publish newsletter
        </button>
        <button className="button button-outline" disabled={busy} onClick={() => submit("discard")}>
          Discard draft
        </button>
      </div>
    </>
  );
}
