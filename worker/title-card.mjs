// Lays out a step title card: a bold title, a gold rule, then the description
// wrapped over as many lines as it needs. ffmpeg's drawtext cannot wrap or
// centre several lines, so each line becomes its own centred drawtext.

const FRAME_HEIGHT = 1080;
const MAX_BLOCK_HEIGHT = 920;

// Character counts per line are tuned to the bundled Barlow fonts so a line stays
// inside roughly 1600 of the 1920 pixels. Each style is tried in order until the
// text fits; the last one is used regardless.
const TITLE_STYLES = [
  { size: 120, chars: 34, maxLines: 2 },
  { size: 96, chars: 42, maxLines: 2 },
  { size: 80, chars: 52, maxLines: 3 },
];
const DESCRIPTION_STYLES = [
  { size: 56, chars: 62, maxLines: 5 },
  { size: 48, chars: 72, maxLines: 7 },
  { size: 40, chars: 86, maxLines: 10 },
];

const TITLE_LINE = 1.1;
const DESCRIPTION_LINE = 1.4;
const RULE_HEIGHT = 8;
const RULE_GAP = 44;

function words(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

// Greedy word wrap. A word longer than a line is split so nothing runs off screen.
// Line breaks typed in the editor start a new line.
export function wrapText(text, maxChars) {
  const lines = [];
  for (const paragraph of String(text || "").split(/\r?\n/)) {
    let line = "";
    for (let word of words(paragraph)) {
      while (word.length > maxChars) {
        if (line) {
          lines.push(line);
          line = "";
        }
        lines.push(word.slice(0, maxChars));
        word = word.slice(maxChars);
      }
      if (!line) line = word;
      else if (line.length + 1 + word.length <= maxChars) line += ` ${word}`;
      else {
        lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

function pick(text, styles) {
  for (const style of styles) {
    const lines = wrapText(text, style.chars);
    if (lines.length <= style.maxLines) return { ...style, lines };
  }
  const last = styles[styles.length - 1];
  return { ...last, lines: wrapText(text, last.chars) };
}

export function layoutTitleCard({ title, description }) {
  const head = pick(title, TITLE_STYLES);
  const body = words(description).length ? pick(description, DESCRIPTION_STYLES) : null;

  const titleStep = Math.round(head.size * TITLE_LINE);
  const bodyStep = body ? Math.round(body.size * DESCRIPTION_LINE) : 0;
  const titleHeight = head.lines.length * titleStep;
  const bodyHeight = body ? body.lines.length * bodyStep : 0;
  let total = titleHeight + RULE_GAP + RULE_HEIGHT + (body ? RULE_GAP + bodyHeight : 0);
  total = Math.min(total, MAX_BLOCK_HEIGHT);

  let y = Math.max(40, Math.round((FRAME_HEIGHT - total) / 2));
  const lines = [];
  for (const text of head.lines) {
    lines.push({ role: "title", text, size: head.size, y });
    y += titleStep;
  }
  y += RULE_GAP - (titleStep - head.size);
  const rule = { y, height: RULE_HEIGHT, width: 420 };
  y += RULE_HEIGHT + RULE_GAP;
  if (body) {
    for (const text of body.lines) {
      if (y + body.size > FRAME_HEIGHT - 40) break;
      lines.push({ role: "description", text, size: body.size, y });
      y += bodyStep;
    }
  }
  return { lines, rule };
}
