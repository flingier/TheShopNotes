import { benches, channel, notes } from "./notes.js";
import Shell from "./Shell.jsx";

const intro = notes[0];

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
          <h2 id="bench-title">Three kinds of work.</h2>
          <p>
            The notes start when the build does. Each machine gets its own
            page in the book.
          </p>
        </div>
        <ul className="bench">
          {benches.map((bench) => (
            <li key={bench.number} className="sheet card">
              <p className="kicker">Bench {bench.number}</p>
              <h3>{bench.title}</h3>
              <p>{bench.line}</p>
              <p className="waiting">First note still on the bench.</p>
            </li>
          ))}
        </ul>
      </section>
    </Shell>
  );
}
