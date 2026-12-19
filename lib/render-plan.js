import { isFinalStep } from "./final-step.js";

export function buildRenderPlan(project) {
  const missing = [];
  if (!project?.intro) missing.push("an intro video");
  // The ending video is optional: the shared end screen always closes the render.
  const steps = Array.isArray(project?.steps) ? project.steps : [];
  steps.forEach((step, index) => {
    if (isFinalStep(step)) return;
    if (!step.video) missing.push(`a video for step ${index + 1}`);
  });
  if (missing.length) return { ok: false, missing };

  const segments = [{ type: "video", pathname: project.intro.pathname, label: "intro" }];
  steps.forEach((step, index) => {
    if (isFinalStep(step)) return;
    const title = (step.title || "").trim();
    const subtitle = (step.subtitle || "").trim();
    if (title || subtitle) {
      segments.push({
        type: "title",
        title: (title || subtitle).slice(0, 80),
        subtitle: (title ? subtitle : "").slice(0, 160),
        label: `step-${index + 1}-title`,
      });
    }
    segments.push({
      type: "video",
      pathname: step.video.pathname,
      label: `step-${index + 1}`,
    });
  });
  if (project.ending?.pathname) {
    segments.push({ type: "video", pathname: project.ending.pathname, label: "ending" });
  }
  segments.push({ type: "endscreen", label: "end-screen" });
  return { ok: true, segments };
}

export function titleCardSeconds(env = process.env) {
  const raw = Number(env.TITLE_CARD_SECONDS ?? 4);
  if (!Number.isFinite(raw)) return 4;
  return Math.min(15, Math.max(1, raw));
}
