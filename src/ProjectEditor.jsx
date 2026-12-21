import { useEffect, useRef, useState } from "react";
import { editorCoverSrc } from "../lib/cover.js";
import { isFinalStep } from "../lib/final-step.js";
import { editorProject } from "./editor-state.js";
import Shell from "./Shell.jsx";
import { api, uploadVideo } from "./upload.js";
import { sessionWaitMessage, usePageMeta, useRequireAdmin } from "./useSession.js";

const ACTIVE = new Set(["queued", "rendering", "publishing"]);
const INTRO_ACTIVE = new Set(["queued", "rendering"]);
const INTRO_STATUS = {
  idle: "Not generated",
  queued: "Queued",
  rendering: "Rendering",
  done: "Done",
  failed: "Failed",
};
const PREVIEW_STATUS = {
  idle: "No preview yet",
  queued: "Preview queued",
  rendering: "Rendering preview",
  done: "Preview ready",
  failed: "Preview failed",
  publishing: "Publishing preview to YouTube",
  published: "Preview published",
};
const PREVIEW_ACTIVE = new Set(["queued", "rendering", "publishing"]);
const STATUS = {
  idle: "Not rendered",
  queued: "Queued",
  rendering: "Rendering",
  preview: "Ready for preview",
  failed: "Failed",
  publishing: "Publishing to YouTube",
  published: "Published",
};

function textValue(value) {
  return typeof value === "string" ? value : "";
}

function metaOf(project) {
  const status =
    project.status === "public" || project.status === "preview" || project.status === "private"
      ? project.status
      : "private";
  return {
    title: textValue(project.title),
    description: textValue(project.description),
    status,
  };
}

function sameMeta(left, right) {
  return left.title === right.title && left.description === right.description && left.status === right.status;
}

function formatBytes(size) {
  if (!size) return "";
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function assetSummary(asset, empty) {
  if (asset?.filename) {
    return (
      <>
        {asset.filename}
        {asset.size ? ` · ${formatBytes(asset.size)}` : ""}
      </>
    );
  }
  if (typeof asset?.src === "string") return asset.src.split("/").pop() || empty;
  return empty;
}

function VideoField({ label, inputId, asset, accept, progress, disabled, onFile, onClear, empty = "No video yet." }) {
  return (
    <div className="video-field">
      <label className="field" htmlFor={inputId}>
        <span>{label}</span>
        <input
          id={inputId}
          type="file"
          accept={accept || "video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.mkv"}
          disabled={disabled}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) onFile(file);
          }}
        />
      </label>
      <p className="hint">
        {assetSummary(asset, empty)}
        {asset && onClear ? (
          <button className="text-button" type="button" onClick={onClear} disabled={disabled}>
            Remove
          </button>
        ) : null}
      </p>
      {progress != null ? (
        <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
          <span style={{ width: `${progress}%` }} />
        </div>
      ) : null}
    </div>
  );
}

export default function ProjectEditor({ id }) {
  return (
    <Shell skip="Skip to the project">
      <Editor id={id} />
    </Shell>
  );
}

function Editor({ id }) {
  const session = useRequireAdmin();
  const saved = useRef(null);
  const [project, setProject] = useState(null);
  const [meta, setMeta] = useState({ title: "", description: "", status: "private" });
  const [steps, setSteps] = useState([]);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [progress, setProgress] = useState(null);
  usePageMeta(project ? `${project.title} — Admin` : "Project — Admin");

  function adopt(next) {
    const project = editorProject(next);
    const previous = saved.current;
    saved.current = project;
    setProject(project);
    setError("");
    setMeta((current) => {
      if (!previous || sameMeta(current, metaOf(previous))) return metaOf(project);
      return current;
    });
    setSteps((current) =>
      project.steps.map((step) => {
        const local = current.find((item) => item.id === step.id);
        const prior = previous?.steps.find((item) => item.id === step.id);
        const title = textValue(step.title);
        const subtitle = textValue(step.subtitle);
        if (!local || !prior || (local.title === prior.title && local.subtitle === prior.subtitle)) {
          return { ...step, title, subtitle };
        }
        return { ...step, title: local.title, subtitle: local.subtitle };
      }),
    );
  }

  useEffect(() => {
    if (session.status !== "ready" || !session.username) return undefined;
    let active = true;
    setMissing(false);
    setError("");
    api(`/api/projects/${encodeURIComponent(id)}`)
      .then((data) => {
        if (active) adopt(data.project);
      })
      .catch((err) => {
        if (!active) return;
        if (err.status === 401) return;
        if (err.status === 404) {
          setMissing(true);
          return;
        }
        setError(err.message || "The project could not be opened.");
      });
    return () => {
      active = false;
    };
  }, [id, session.status, session.username]);

  useEffect(() => {
    const watching =
      ACTIVE.has(project?.render?.status) ||
      INTRO_ACTIVE.has(project?.introJob?.status) ||
      PREVIEW_ACTIVE.has(project?.previewRender?.status);
    if (!project || !watching) return undefined;
    const timer = setInterval(() => {
      api(`/api/projects/${encodeURIComponent(id)}`)
        .then((data) => adopt(data.project))
        .catch(() => {});
    }, 3000);
    return () => clearInterval(timer);
  }, [id, project?.render?.status, project?.introJob?.status, project?.previewRender?.status]);

  async function saveDrafts() {
    let current = saved.current;
    if (!sameMeta(meta, metaOf(current))) {
      const data = await api(`/api/projects/${current.id}`, {
        method: "PATCH",
        body: JSON.stringify(meta),
      });
      current = data.project;
    }
    for (const step of steps) {
      const prev = current.steps.find((item) => item.id === step.id);
      if (!prev || (step.title === prev.title && step.subtitle === prev.subtitle)) continue;
      const data = await api(`/api/projects/${current.id}/steps/${step.id}`, {
        method: "PATCH",
        body: JSON.stringify({ title: step.title, subtitle: step.subtitle }),
      });
      current = data.project;
    }
    adopt(current);
    return current;
  }

  async function run(work) {
    if (pending) return;
    setError("");
    setPending(true);
    try {
      await work();
    } catch (err) {
      setError(err.message || "Request failed.");
    } finally {
      setPending(false);
      setProgress(null);
    }
  }

  async function uploadTo(slot, role, file, apply) {
    await run(async () => {
      const asset = await uploadVideo({
        file,
        projectId: id,
        role,
        onProgress: (value) => setProgress({ slot, value }),
      });
      const data = await apply(asset);
      adopt(data.project);
    });
  }

  const introJob = project?.introJob?.status ? project.introJob : { status: "idle", stale: false, error: "" };
  const previewRender = project?.previewRender?.status
    ? project.previewRender
    : { status: "idle", stale: false, error: "", outputPathname: null };
  const busy =
    pending ||
    ACTIVE.has(project?.render?.status) ||
    INTRO_ACTIVE.has(introJob.status) ||
    PREVIEW_ACTIVE.has(previewRender.status);
  const render = project?.render;
  const previewCount = steps.filter((step) => !isFinalStep(step) && step.preview === true).length;
  const drawing = editorCoverSrc(project?.cover);

  if (!session.username) {
    return (
      <section className="wrap auth-wrap">
        <p className="waiting waiting-on-navy">
          {sessionWaitMessage(session)}
        </p>
      </section>
    );
  }
  if (missing) {
    return (
      <section className="wrap auth-wrap">
        <div className="sheet auth-sheet">
          <p className="kicker">Admin</p>
          <h1>Not in the book.</h1>
          <a className="text-link" href="/admin">
            All projects
          </a>
        </div>
      </section>
    );
  }
  if (!project) {
    return (
      <section className="wrap auth-wrap">
        {error ? (
          <div className="sheet auth-sheet">
            <p className="kicker">Admin</p>
            <h1>Could not open this project.</h1>
            <p className="form-error" role="alert">
              {error}
            </p>
            <a className="text-link" href="/admin">
              All projects
            </a>
          </div>
        ) : (
          <p className="waiting waiting-on-navy">Opening the project.</p>
        )}
      </section>
    );
  }

  return (
    <section className="wrap auth-wrap">
      <div className="sheet editor-sheet">
        <p className="kicker">Admin</p>
        <h1>{textValue(project.title) || "Project"}</h1>
        <form
          className="auth-form"
          onSubmit={(event) => {
            event.preventDefault();
            run(saveDrafts);
          }}
        >
          <label className="field" htmlFor="project-title">
            <span>Name</span>
            <input
              id="project-title"
              required
              maxLength={120}
              value={meta.title}
              disabled={busy}
              onChange={(event) => setMeta({ ...meta, title: event.target.value })}
            />
          </label>
          <label className="field" htmlFor="project-description">
            <span>Description</span>
            <textarea
              id="project-description"
              maxLength={4000}
              value={meta.description}
              disabled={busy}
              onChange={(event) => setMeta({ ...meta, description: event.target.value })}
            />
          </label>
          {drawing ? (
            <img
              className="cover-preview"
              id="project-image"
              src={drawing.src}
              width={drawing.width}
              height={drawing.height}
              alt={drawing.alt}
            />
          ) : null}
          <VideoField
            label="Image"
            inputId="cover-file"
            asset={project.cover}
            empty="No image yet."
            accept="image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif"
            progress={progress?.slot === "cover" ? progress.value : null}
            disabled={busy}
            onFile={(file) =>
              uploadTo("cover", "cover", file, (asset) =>
                api(`/api/projects/${id}`, { method: "PATCH", body: JSON.stringify({ cover: asset }) }),
              )
            }
            onClear={() =>
              run(async () => {
                const data = await api(`/api/projects/${id}`, {
                  method: "PATCH",
                  body: JSON.stringify({ cover: null }),
                });
                adopt(data.project);
              })
            }
          />
          <label className="field" htmlFor="project-status">
            <span>Status</span>
            <select
              id="project-status"
              value={meta.status}
              disabled={busy}
              onChange={(event) => setMeta({ ...meta, status: event.target.value })}
            >
              <option value="private">Private</option>
              <option value="preview">Preview</option>
              <option value="public">Public</option>
            </select>
          </label>
          <p className="hint">
            Private stays off the site. Preview is a card on the bench only. Public is the card and the full project page.
          </p>
          <button className="button button-navy" id="save-project" type="submit" disabled={busy}>
            Save project
          </button>
        </form>

        <VideoField
          label="Intro video"
          inputId="intro-file"
          asset={project.intro}
          progress={progress?.slot === "intro" ? progress.value : null}
          disabled={busy}
          onFile={(file) =>
            uploadTo("intro", "intro", file, (asset) =>
              api(`/api/projects/${id}`, { method: "PATCH", body: JSON.stringify({ intro: asset }) }),
            )
          }
          onClear={() =>
            run(async () => {
              const data = await api(`/api/projects/${id}`, {
                method: "PATCH",
                body: JSON.stringify({ intro: null }),
              });
              adopt(data.project);
            })
          }
        />
        <p id="intro-status" className="status-line" aria-live="polite">
          {INTRO_STATUS[introJob.status] || introJob.status}
          {introJob.stale ? " · name or cover changed" : ""}
        </p>
        <p className="hint">
          {drawing
            ? "Five seconds. The opener is the same on every project. The ending uses this cover and name. Generating again replaces the intro video."
            : "Add a cover image, then generate the intro."}
        </p>
        {typeof introJob.error === "string" && introJob.error ? (
          <p className="form-error" role="alert">
            {introJob.error}
          </p>
        ) : null}
        <div className="actions">
          <button
            className="button button-navy"
            id="generate-intro"
            type="button"
            disabled={busy || !drawing}
            onClick={() =>
              run(async () => {
                await saveDrafts();
                const data = await api(`/api/projects/${id}/intro`, { method: "POST" });
                adopt(data.project);
              })
            }
          >
            Generate intro video
          </button>
        </div>
        {typeof project.intro?.pathname === "string" && project.intro.pathname ? (
          <div className="frame project-frame">
            <video
              id="intro-preview"
              key={project.intro.pathname}
              controls
              playsInline
              src={`/api/media?pathname=${encodeURIComponent(project.intro.pathname)}`}
            />
          </div>
        ) : null}
        <VideoField
          label="Ending video (optional)"
          inputId="ending-file"
          asset={project.ending}
          empty="No ending video. The end screen still closes the render."
          progress={progress?.slot === "ending" ? progress.value : null}
          disabled={busy}
          onFile={(file) =>
            uploadTo("ending", "ending", file, (asset) =>
              api(`/api/projects/${id}`, { method: "PATCH", body: JSON.stringify({ ending: asset }) }),
            )
          }
          onClear={() =>
            run(async () => {
              const data = await api(`/api/projects/${id}`, {
                method: "PATCH",
                body: JSON.stringify({ ending: null }),
              });
              adopt(data.project);
            })
          }
        />

        <div className="section-head">
          <h2>Steps</h2>
          <button
            className="button button-line"
            id="add-step"
            type="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const data = await api(`/api/projects/${id}/steps`, {
                  method: "POST",
                  body: JSON.stringify({ title: "", subtitle: "" }),
                });
                adopt(data.project);
              })
            }
          >
            Add step
          </button>
        </div>
        <p className="hint">
          A step with a title gets a title card before its video: the title in bold, then the description wrapped over
          as many lines as it needs. Leave both blank to cut straight to the video.
          Final step stays last and is the end screen.
        </p>
        <ol className="steps">
          {steps.map((step, index) => {
            const final = isFinalStep(step);
            return (
            <li key={step.id} className="step-card">
              <p className="kicker">{final ? "End screen" : `Step ${index + 1}`}</p>
              <label className="field" htmlFor={`step-title-${step.id}`}>
                <span>Title</span>
                <input
                  id={`step-title-${step.id}`}
                  maxLength={120}
                  value={textValue(step.title)}
                  disabled={busy || final}
                  readOnly={final}
                  onChange={(event) =>
                    setSteps((current) =>
                      current.map((item) => (item.id === step.id ? { ...item, title: event.target.value } : item)),
                    )
                  }
                />
              </label>
              {final ? (
                <p className="hint" id={`final-step-${step.id}`}>
                  Plays the same end screen on every finished video. It cannot be renamed, moved, or removed.
                </p>
              ) : (
                <>
              <label className="field" htmlFor={`step-subtitle-${step.id}`}>
                <span>Description</span>
                <textarea
                  id={`step-subtitle-${step.id}`}
                  maxLength={500}
                  value={textValue(step.subtitle)}
                  disabled={busy}
                  onChange={(event) =>
                    setSteps((current) =>
                      current.map((item) =>
                        item.id === step.id ? { ...item, subtitle: event.target.value } : item,
                      ),
                    )
                  }
                />
              </label>
              <label className="check-field" htmlFor={`step-preview-${step.id}`}>
                <input
                  id={`step-preview-${step.id}`}
                  type="checkbox"
                  checked={step.preview === true}
                  disabled={busy}
                  onChange={(event) => {
                    const preview = event.target.checked;
                    run(async () => {
                      const data = await api(`/api/projects/${id}/steps/${step.id}`, {
                        method: "PATCH",
                        body: JSON.stringify({ preview }),
                      });
                      adopt(data.project);
                    });
                  }}
                />
                <span>Include in preview</span>
              </label>
              <VideoField
                label="Step video"
                inputId={`step-file-${step.id}`}
                asset={step.video}
                progress={progress?.slot === step.id ? progress.value : null}
                disabled={busy}
                onFile={(file) =>
                  uploadTo(step.id, "step", file, async (asset) => {
                    await saveDrafts();
                    return api(`/api/projects/${id}/steps/${step.id}`, {
                      method: "PATCH",
                      body: JSON.stringify({ video: asset }),
                    });
                  })
                }
                onClear={() =>
                  run(async () => {
                    const data = await api(`/api/projects/${id}/steps/${step.id}`, {
                      method: "PATCH",
                      body: JSON.stringify({ video: null }),
                    });
                    adopt(data.project);
                  })
                }
              />
              <div className="actions">
                <button
                  className="button button-line"
                  type="button"
                  disabled={busy || index === 0}
                  onClick={() => move(index, -1)}
                >
                  Move up
                </button>
                <button
                  className="button button-line"
                  type="button"
                  disabled={busy || index === steps.length - 1 || isFinalStep(steps[index + 1])}
                  onClick={() => move(index, 1)}
                >
                  Move down
                </button>
                <button
                  className="button button-danger"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const data = await api(`/api/projects/${id}/steps/${step.id}`, { method: "DELETE" });
                      adopt(data.project);
                    })
                  }
                >
                  Remove step
                </button>
              </div>
                </>
              )}
            </li>
            );
          })}
        </ol>

        <div className="section-head">
          <h2>Render</h2>
          <p id="render-status" className="status-line" aria-live="polite">
            {STATUS[render?.status] || render?.status || "Not rendered"}
            {render.stale ? " · sources changed" : ""}
          </p>
        </div>
        <p className="hint">Queues the intro, each step, the ending video if there is one, and the end screen. Mixed sizes and frame rates are normalized.</p>
        <p className="hint">
          Render preview video uses only the steps marked Include in preview ({previewCount} marked), with the same intro and
          end screen. While the project status is Preview, the finished preview plays on its card on The Bench.
        </p>
        {render.stale ? (
          <p className="form-error" role="status">
            Render again before publishing. The project changed after this cut.
          </p>
        ) : null}
        {typeof render.error === "string" && render.error ? (
          <p className="form-error" role="alert">
            {render.error}
          </p>
        ) : null}
        <div className="actions">
          <button
            className="button button-navy"
            id="render-final"
            type="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await saveDrafts();
                const data = await api(`/api/projects/${id}/render`, { method: "POST" });
                adopt(data.project);
              })
            }
          >
            Render final video
          </button>
          <button
            className="button button-line"
            id="render-preview"
            type="button"
            disabled={busy || previewCount === 0}
            onClick={() =>
              run(async () => {
                await saveDrafts();
                const data = await api(`/api/projects/${id}/preview-render`, { method: "POST" });
                adopt(data.project);
              })
            }
          >
            Render preview video
          </button>
          {render.status === "preview" && !render.stale ? (
            <button
              className="button button-navy"
              id="approve-publish"
              type="button"
              disabled={pending}
              onClick={() =>
                run(async () => {
                  const data = await api(`/api/projects/${id}/publish`, { method: "POST" });
                  adopt(data.project);
                })
              }
            >
              Approve & publish
            </button>
          ) : null}
        </div>
        <p id="preview-render-status" className="status-line" aria-live="polite">
          {PREVIEW_STATUS[previewRender.status] || previewRender.status}
          {previewRender.stale ? " · steps changed since this preview" : ""}
        </p>
        {previewRender.status === "done" && !previewRender.stale ? (
          <div className="actions">
            <button
              className="button button-navy"
              id="publish-preview"
              type="button"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const data = await api(`/api/projects/${id}/preview-publish`, { method: "POST" });
                  adopt(data.project);
                })
              }
            >
              Approve & publish preview
            </button>
          </div>
        ) : null}
        {previewRender.youtubeMock ? (
          <p className="hint" id="preview-youtube-link">
            YouTube upload of the preview was mocked. Nothing was sent to the channel.
          </p>
        ) : typeof previewRender.youtubeUrl === "string" && previewRender.youtubeUrl ? (
          <p className="hint">
            Preview on YouTube, in the Preview playlist:{" "}
            <a id="preview-youtube-link" className="text-link" href={previewRender.youtubeUrl} target="_blank" rel="noopener noreferrer">
              {previewRender.youtubeUrl}
            </a>
          </p>
        ) : null}
        {typeof previewRender.error === "string" && previewRender.error ? (
          <p className="form-error" role="alert">
            {previewRender.error}
          </p>
        ) : null}
        {typeof previewRender.outputPathname === "string" && previewRender.outputPathname ? (
          <div className="frame project-frame">
            <video
              id="preview-cut-player"
              key={previewRender.outputPathname}
              controls
              playsInline
              src={`/api/media?pathname=${encodeURIComponent(previewRender.outputPathname)}`}
            />
          </div>
        ) : null}
        {typeof render.outputPathname === "string" && render.outputPathname ? (
          <div className="frame project-frame">
            <video
              id="preview-player"
              key={render.outputPathname}
              controls
              src={`/api/media?pathname=${encodeURIComponent(render.outputPathname)}`}
            />
          </div>
        ) : null}
        {typeof render?.log === "string" && render.log && !project.youtubeMock ? (
          <pre className="render-log">{render.log}</pre>
        ) : null}
        {project.youtubeMock ? (
          <p className="hint" id="youtube-link">
            YouTube upload was mocked. Nothing was sent to the channel.
            {project.youtubeVideoId ? ` Reference ${project.youtubeVideoId}.` : ""}
          </p>
        ) : null}
        {!project.youtubeMock && typeof project.youtubeUrl === "string" && project.youtubeUrl ? (
          <a id="youtube-link" className="text-link" href={project.youtubeUrl} target="_blank" rel="noopener noreferrer">
            {project.youtubeUrl}
          </a>
        ) : null}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <p>
          <a className="text-link" href={`/projects/${project.id}`}>
            View on the site
          </a>
        </p>
        <div className="actions">
          <a className="button button-line" href="/admin">
            All projects
          </a>
          <button
            className="button button-danger"
            type="button"
            disabled={busy}
            onClick={() => {
              if (!window.confirm("Delete this project and its videos?")) return;
              run(async () => {
                await api(`/api/projects/${id}`, { method: "DELETE" });
                window.location.assign("/admin");
              });
            }}
          >
            Delete project
          </button>
        </div>
      </div>
    </section>
  );

  function move(index, direction) {
    const next = steps.slice();
    const target = index + direction;
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    setSteps(next);
    run(async () => {
      await saveDrafts();
      const data = await api(`/api/projects/${id}/reorder`, {
        method: "POST",
        body: JSON.stringify({ ids: next.map((step) => step.id) }),
      });
      adopt(data.project);
    });
  }
}
