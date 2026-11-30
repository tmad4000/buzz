import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { router } from "@/app/router";
import { appBuild } from "@/shared/lib/appBuild";
import decisions from "./decisions.js?raw";
import { readViews, viewDocument, visibleRows, type View } from "./view";
import "./mutable.css";

const sample = {
  id: "decisions",
  title: "Decisions by source",
  code: decisions,
};
const subscribe = (notify: () => void) =>
  router.subscribe("onResolved", notify);
const route = () => window.location.hash || "/";
export function MutableSidebar({ owner }: { owner: string }) {
  const chat = useSyncExternalStore(subscribe, route);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="mutable-tab"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Customize Buzz
      </button>
      {open && (
        <Panel
          key={owner + chat}
          owner={owner}
          chat={chat}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}

function Panel({
  owner,
  chat,
  close,
}: {
  owner: string;
  chat: string;
  close: () => void;
}) {
  const libraryKey = "buzz.mutable.v1.library." + owner;
  const sessionKey = "buzz.mutable.v1.chat." + owner + "." + chat;
  const [library, setLibrary] = useState(() =>
    readViews(localStorage, libraryKey),
  );
  const [view, setView] = useState<View | undefined>(
    () => readViews(sessionStorage, sessionKey)[0],
  );
  const [html, setHtml] = useState("");
  const [prompt, setPrompt] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"view" | "source">("view");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!view) {
      setHtml("");
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let revision = 0;
    let lastRows = "";
    const refresh = async () => {
      const rows = visibleRows();
      const fingerprint = JSON.stringify(rows);
      if (lastRows === fingerprint) return;
      lastRows = fingerprint;
      const job = ++revision;
      try {
        const result = await invoke<string>("mutable_render", {
          code: view.code,
          rows,
        });
        if (active && job === revision) setHtml(viewDocument(result));
      } catch (e) {
        if (active && job === revision) {
          setHtml("");
          setStatus(String(e));
        }
      }
    };
    setHtml("");
    void refresh();
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => void refresh(), 180);
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => {
      active = false;
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [view]);
  function select(next?: View) {
    try {
      if (next) sessionStorage.setItem(sessionKey, JSON.stringify([next]));
      else sessionStorage.removeItem(sessionKey);
      setView(next);
      setStatus("");
    } catch (e) {
      setStatus(String(e));
    }
  }
  function save(next: View[]) {
    try {
      localStorage.setItem(libraryKey, JSON.stringify(next));
      setLibrary(next);
    } catch (e) {
      setStatus(String(e));
    }
  }
  async function submit() {
    if (!prompt.trim() || busy) return;
    setBusy(true);
    setStatus(
      mode === "view" ? "Codex is writing your view…" : "Opening Terminal…",
    );
    try {
      if (mode === "source") {
        await invoke("mutable_source", { prompt, action: "edit" });
        if (mounted.current) setStatus("Source session opened in Terminal.");
      } else {
        const code = await invoke<string>("mutable_generate", {
          prompt,
          previous: view?.code ?? "",
        });
        await invoke("mutable_render", { code, rows: [] });
        if (mounted.current)
          select({
            id: crypto.randomUUID(),
            title: prompt.trim().slice(0, 90),
            code,
          });
      }
    } catch (e) {
      if (mounted.current) setStatus(String(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  const saved = library.some((v) => v.id === view?.id);
  return (
    <aside className="mutable-panel" aria-label="Customize Buzz">
      <header>
        <h2>Customize Buzz</h2>
        <button type="button" onClick={close} aria-label="Close Customize Buzz">
          ×
        </button>
      </header>
      <nav aria-label="Customization scope">
        {(["view", "source"] as const).map((m) => (
          <button
            type="button"
            key={m}
            aria-pressed={m === mode}
            onClick={() => {
              setMode(m);
              setStatus("");
            }}
          >
            {m === "view" ? "Personal views" : "App source"}
          </button>
        ))}
      </nav>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label htmlFor="mutable-prompt">
          {mode === "view"
            ? "What would you like to see?"
            : "What should Buzz do differently?"}
        </label>
        <textarea
          id="mutable-prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          maxLength={12000}
          rows={3}
          placeholder={
            mode === "view"
              ? "Show decisions blocking an agent, grouped by source in a two-dimensional layout."
              : "Describe a change to the app…"
          }
        />
        <p>
          {mode === "view"
            ? "Codex writes the view. Messages from the open timeline are rendered on this Mac."
            : "Open interactive Codex in your personal Buzz checkout. You can edit, test, build and review changes there."}
        </p>
        <button
          type="submit"
          className="mutable-primary"
          disabled={busy || !prompt.trim()}
        >
          {mode === "view" ? "Create temporary view" : "Open coding session"}
        </button>
      </form>
      {status && <p role="status">{status}</p>}
      {mode === "view" ? (
        <>
          <div className="mutable-library">
            <label htmlFor="mutable-choice">Views</label>
            <select
              id="mutable-choice"
              value={view?.id ?? ""}
              onChange={(e) =>
                select(
                  [sample, ...library, ...(view ? [view] : [])].find(
                    (v) => v.id === e.target.value,
                  ),
                )
              }
            >
              <option value="">Original Buzz</option>
              <option value={sample.id}>Decisions by source</option>
              {library
                .filter((v) => v.id !== sample.id)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title}
                  </option>
                ))}
              {view && !saved && view.id !== sample.id && (
                <option value={view.id}>{view.title}</option>
              )}
            </select>
          </div>
          {view && (
            <>
              <div className="mutable-actions">
                {view.id !== sample.id && (
                  <button
                    type="button"
                    onClick={() =>
                      save(
                        saved
                          ? library.filter((v) => v.id !== view.id)
                          : [...library, view],
                      )
                    }
                  >
                    {saved ? "Remove from saved" : "Save view"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    select();
                    close();
                  }}
                >
                  Back to original
                </button>
              </div>
              {html && <iframe title={view.title} sandbox="" srcDoc={html} />}
            </>
          )}
        </>
      ) : (
        <div className="mutable-actions">
          <button
            type="button"
            onClick={() =>
              void invoke("mutable_source", { prompt: "", action: "preview" })
                .then(() =>
                  setStatus(
                    "Terminal is building Buzz Personal from your checkout.",
                  ),
                )
                .catch((e) => setStatus(String(e)))
            }
          >
            Build personal app
          </button>
          <button
            type="button"
            onClick={() =>
              void invoke("mutable_source", { prompt: "", action: "patch" })
                .then(() =>
                  setStatus(
                    "Terminal will export your changes and reveal the patch in Finder.",
                  ),
                )
                .catch((e) => setStatus(String(e)))
            }
          >
            Export contribution patch
          </button>
        </div>
      )}
      <footer>Buzz Mutable · {appBuild.version}</footer>
    </aside>
  );
}
