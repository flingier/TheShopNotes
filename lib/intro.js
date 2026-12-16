import { staticCoverImage } from "./cover.js";

const STORED_COVER_RE =
  /^projects\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/cover\/[A-Za-z0-9._-]{1,160}$/;

// Opening, crossfade, and ending overlap to 5 seconds: 4 + 1.5 - 0.5.
export const INTRO_SPEC = {
  width: 1920,
  height: 1080,
  fps: 30,
  duration: 5,
  openingSeconds: 4,
  endingSeconds: 1.5,
  fadeSeconds: 0.5,
};

// Shared end card appended after every full project render.
export const END_SCREEN_SPEC = {
  width: 1920,
  height: 1080,
  fps: 30,
  duration: 3,
};

export function blankIntroJob() {
  return {
    status: "idle",
    jobId: null,
    claimedAt: null,
    queuedAt: null,
    log: "",
    error: "",
    stale: false,
    updatedAt: null,
  };
}

// The ending card uses the same drawing as the bench card: a shipped /bench file, or a stored cover.
export function introCoverRef(cover) {
  const drawing = staticCoverImage(cover);
  if (drawing) return { src: drawing.src };
  if (cover && typeof cover.pathname === "string" && STORED_COVER_RE.test(cover.pathname)) {
    return { pathname: cover.pathname };
  }
  return null;
}

export function introOutputPath(projectId, jobId) {
  return `projects/${projectId}/intro/${jobId}.mp4`;
}

export function introTitleText(title) {
  return String(title || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleUpperCase("en-US");
}

export function introTitleFontSize(title) {
  const length = introTitleText(title).length;
  if (length > 36) return 64;
  if (length > 24) return 78;
  if (length > 16) return 92;
  return 108;
}
