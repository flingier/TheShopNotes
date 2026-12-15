import { requireWorker } from "./guard.js";
import { httpError, readJsonBody, sendError, sendJson } from "./http.js";
import { claimNextJob, jobPayload, reportJob } from "./projects.js";

export async function handleWorker(req, res) {
  try {
    if (req.method !== "POST") {
      return sendJson(res, 405, { error: "Method not allowed." }, { Allow: "POST" });
    }
    requireWorker(req);
    const body = await readJsonBody(req, 200_000);
    if (body.action === "claim") {
      const claimed = await claimNextJob();
      if (!claimed) return sendJson(res, 200, { job: null });
      return sendJson(res, 200, { job: jobPayload(claimed.kind, claimed.project) });
    }
    if (body.action === "report") {
      const result = await reportJob(body);
      return sendJson(res, 200, { ok: true, ignored: result.ignored });
    }
    throw httpError(400, "That action is not valid.");
  } catch (error) {
    return sendError(res, error);
  }
}
