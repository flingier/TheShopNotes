export function editorProject(project) {
  if (!project || typeof project !== "object" || Array.isArray(project)) {
    return fail();
  }
  const render = project.render;
  const steps = project.steps;
  if (!Array.isArray(steps) || !render || typeof render !== "object" || typeof render.status !== "string") {
    return fail();
  }
  if (steps.some((step) => !step || typeof step !== "object" || typeof step.id !== "string" || !step.id)) {
    return fail();
  }
  return project;
}

function fail() {
  const error = new Error("The project could not be opened.");
  error.status = 502;
  throw error;
}
