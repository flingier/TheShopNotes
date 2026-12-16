const STATIC_COVER_RE = /^\/bench\/[a-z0-9-]+\.webp$/;
const STORED_COVER_RE =
  /^projects\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/cover\/[A-Za-z0-9._-]{1,160}$/;

function size(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > 10000) return fallback;
  return Math.round(number);
}

// Public drawings shipped in /bench. Anything else is ignored so a stored value cannot become an off-site image URL.
export function staticCoverImage(cover) {
  if (!cover || typeof cover !== "object" || typeof cover.src !== "string") return null;
  if (!STATIC_COVER_RE.test(cover.src)) return null;
  return {
    src: cover.src,
    width: size(cover.width, 1280),
    height: size(cover.height, 720),
    alt: typeof cover.alt === "string" ? cover.alt.slice(0, 400) : "",
  };
}

// Preview used by the project editor: a static drawing, or a cover uploaded into storage.
export function editorCoverSrc(cover) {
  const drawing = staticCoverImage(cover);
  if (drawing) return drawing;
  const pathname = cover?.pathname;
  if (typeof pathname !== "string" || !STORED_COVER_RE.test(pathname)) return null;
  return {
    src: `/api/media?pathname=${encodeURIComponent(pathname)}`,
    width: 1280,
    height: 720,
    alt: "Cover image",
  };
}
