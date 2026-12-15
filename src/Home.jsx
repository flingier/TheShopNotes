import { useEffect, useState } from "react";
import { chooseBenchCards } from "./bench-cards.js";
import { benchProjects, channel, notes } from "./notes.js";
import Shell from "./Shell.jsx";
import { useSession } from "./useSession.js";

const intro = notes[0];

const STATUS_LABEL = {
  preview: "Preview",
  public: "Public",
};

function BenchCards() {
  const session = useSession();
  const [cards, setCards] = useState(benchProjects);
  const [live, setLive] = useState(false);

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
    <ul className="bench">
      {items.map((project) => {
        const linked = live && project.status === "public";
        const editable = live && session.username && project.status === "preview";
        const image = project.image;
        const cover = project.coverPathname
          ? `/api/media?pathname=${encodeURIComponent(project.coverPathname)}`
          : "";
        const body = (
          <>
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
              {editable ? (
                <a className="text-link" href={`/admin/projects/${project.id}`}>
                  Edit
                </a>
              ) : null}
            </div>
          </>
        );
        if (linked) {
          return (
            <li key={project.id}>
              <a className="sheet project-card" href={`/projects/${project.id}`}>
                {body}
              </a>
            </li>
          );
        }
        return (
          <li key={project.id} className="sheet project-card">
            {body}
          </li>
        );
      })}
    </ul>
  );
}

export default function Home() {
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
            <a className="button button-line" href="/projects">
              Projects
            </a>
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
