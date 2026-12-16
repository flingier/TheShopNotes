export const FINAL_STEP_KIND = "endscreen";
export const FINAL_STEP_TITLE = "Final step";
export const FINAL_STEP_SEED_ID = "final-step";

export function isFinalStep(step) {
  return Boolean(step) && step.kind === FINAL_STEP_KIND;
}

// Stable per project so a migration and a new project agree, and a second run does not mint a new id.
export function finalStepId(projectId) {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  const text = `endscreen:${projectId}`;
  for (let i = 0; i < text.length; i += 1) {
    a ^= text.charCodeAt(i);
    a = Math.imul(a, 0x01000193);
    b ^= text.charCodeAt(text.length - 1 - i);
    b = Math.imul(b, 0x01000193);
  }
  const chunks = [];
  for (let i = 0; i < 4; i += 1) {
    a = Math.imul(a ^ (b + i), 0x45d9f3b);
    b = Math.imul(b ^ (a + i), 0x45d9f3b);
    chunks.push((a >>> 0).toString(16).padStart(8, "0"), (b >>> 0).toString(16).padStart(8, "0"));
  }
  const raw = chunks.join("").slice(0, 32);
  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}-${raw.slice(16, 20)}-${raw.slice(20, 32)}`;
}

export function finalStepDocument(projectId) {
  return {
    id: finalStepId(projectId),
    kind: FINAL_STEP_KIND,
    title: FINAL_STEP_TITLE,
    subtitle: "",
    video: null,
  };
}

// Returns the same object when the final step is already last with its fixed title.
export function ensureDocumentFinalStep(doc) {
  const steps = Array.isArray(doc?.steps) ? doc.steps : [];
  const finalIndex = steps.findIndex(isFinalStep);
  if (
    finalIndex === steps.length - 1 &&
    finalIndex >= 0 &&
    steps[finalIndex].title === FINAL_STEP_TITLE &&
    steps.filter(isFinalStep).length === 1
  ) {
    return doc;
  }
  const existing = steps.find(isFinalStep);
  const rest = steps.filter((step) => !isFinalStep(step));
  const final = existing
    ? { ...existing, kind: FINAL_STEP_KIND, title: FINAL_STEP_TITLE }
    : finalStepDocument(doc.id);
  return { ...doc, steps: [...rest, final] };
}

export function pinFinalStep(doc) {
  const pinned = ensureDocumentFinalStep(doc);
  if (pinned !== doc) doc.steps = pinned.steps;
  return doc;
}
