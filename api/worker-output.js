import { handleWorkerOutput } from "../lib/upload-http.js";

export default function workerOutput(req, res) {
  return handleWorkerOutput(req, res);
}
