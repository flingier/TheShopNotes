import { useEffect, useRef, useState } from "react";
import { benchCardActions, chooseBenchCards } from "./bench-cards.js";
import { benchProjects, channel, notes } from "./notes.js";
import Shell from "./Shell.jsx";
import { isAdminSession, useSession } from "./useSession.js";

const intro = notes[0];

const STATUS_LABEL = {
  preview: "Preview",
  public: "Public",
};

function PreviewDialog({ preview, onClose }) {
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (preview && !dialog.open) dialog.showModal();
    if (!preview && dialog.open) dialog.close();
  }, [preview]);

  return (
    <dialog
      ref={dialogRef}
      className="modal video-modal"
      aria-label={preview ? `${preview.title} preview` : "Preview"}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === dialogRef.current) dialogRef.current.close();
      }}
    >
      {preview ? (
        <div className="sheet modal-sheet video-modal-sheet">
          <div className="video-modal-head">
            <p className="kicker">Preview</p>
            <button className="text-button" type="button" onClick={() => dialogRef.current?.close()}>
              Close
            </button>
          </div>
          <h2>{preview.title}</h2>
          <div className="frame">
            <video key={preview.src} src={preview.src} controls autoPlay playsInline />
          </div>
        </div>
      ) : null}
    </dialog>
  );
}

function BenchCards() {
  const session = useSession();
  const admin = isAdminSession(session);
  const [cards, setCards] = useState(benchProjects);
  const [live, setLive] = useState(false);
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/bench", { headers: { Accept: "application/json" }, signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("storage");
        return response.json();
      })
      .then((data) => {
        const next = chooseBenchCards(data && data.projects);
        setCards(next.cards);
        setLive(next.live);
      })
      .catch((error) => {
        if (error?.name === "AbortError") return;
        const next = chooseBenchCards(null);
        setCards(next.cards);
        setLive(next.live);
      });
    return () => controller.abort();
  }, []);

  const items = cards;
  return (
    <>
    <ul className="bench">
      {items.map((project) => {
        const { openHref, editHref } = benchCardActions(project, { live, admin });
        const image = project.image;
        const cover = project.coverPathname
          ? `/api/media?pathname=${encodeURIComponent(project.coverPathname)}`
          : "";
        const previewVideo =
          project.status === "preview" && typeof project.previewVideoPathname === "string" && project.previewVideoPathname
            ? `/api/media?pathname=${encodeURIComponent(project.previewVideoPathname)}`
            : "";
        return (
          <li key={project.id} className="sheet project-card">
            {image ? (
              <img
                src={image.src}
                width={image.width}
                height={image.height}
                alt={image.alt}
                loading="lazy"
                decoding="async"
              />
            ) : cover ? (
              <img src={cover} alt="" width={1280} height={720} loading="lazy" decoding="async" />
            ) : null}
            <div className="project-copy">
              <p className="project-status">{STATUS_LABEL[project.status] || project.status}</p>
              <h3>{project.title}</h3>
              <p>{project.description}</p>
              {openHref || editHref || previewVideo ? (
                <p className="card-actions">
                  {previewVideo ? (
                    <button
                      className="text-link link-button"
                      type="button"
                      onClick={() => setPreview({ title: project.title, src: previewVideo })}
                    >
                      Watch preview
                    </button>
                  ) : null}
                  {openHref ? (
                    <a className="text-link" href={openHref}>
                      Open
                    </a>
                  ) : null}
                  {editHref ? (
                    <a className="text-link" href={editHref}>
                      Edit
                    </a>
                  ) : null}
                </p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
    <PreviewDialog preview={preview} onClose={() => setPreview(null)} />
    </>
  );
}

export default function Home() {
  const loggedIn = isAdminSession(useSession());

  return (
    <Shell>
      <section className="wrap hero-wrap" id="top">
        <div className="sheet hero">
          <p className="kicker">{channel.mark}</p>
          <h1>{channel.name}</h1>
          <ul className="stamps">
            {channel.line.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p className="invite">{channel.invite}</p>
          <div className="actions">
            <a className="button button-navy" href="#intro">
              Watch the intro
            </a>
            {loggedIn ? (
              <a className="button button-line" href="/projects">
                Projects
              </a>
            ) : null}
            <a
              className="button button-line"
              href={channel.subscribeUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Subscribe
            </a>
          </div>
          <dl className="titleblock">
            <div>
              <dt>Sheet</dt>
              <dd>01</dd>
            </div>
            <div>
              <dt>Channel</dt>
              <dd>Open</dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="wrap" id="intro" aria-labelledby="intro-title">
        <div className="sheet note">
          <div className="note-copy">
            <p className="kicker">Note {intro.number}</p>
            <h2 id="intro-title">{intro.title}</h2>
            <p className="summary">{intro.summary}</p>
            <p className="meta">
              <span>{intro.length}</span>
              <span>{channel.handle}</span>
            </p>
            <a
              className="text-link"
              href={`https://www.youtube.com/watch?v=${intro.youtubeId}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open on YouTube
            </a>
          </div>
          <div className="frame">
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${intro.youtubeId}`}
              title={`${channel.name} — ${intro.title}`}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
            />
          </div>
        </div>
      </section>

      <section className="wrap" id="bench" aria-labelledby="bench-title">
        <div className="bench-head">
          <p className="kicker kicker-on-navy">The bench</p>
          <h2 id="bench-title">Workshop projects.</h2>
          <p>
            The bench is where the workshop projects live. Things that fly,
            drive and float are designed, 3D-printed and CNC-machined in the
            shop, then documented step by step.
          </p>
          <p>
            Build videos are on the YouTube channel{" "}
            <a href={channel.url} target="_blank" rel="noopener noreferrer">
              {channel.handle}
            </a>
            .
          </p>
        </div>
        <BenchCards />
      </section>
    </Shell>
  );
}
