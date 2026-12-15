import { handleWorker } from "../lib/worker-http.js";

export default function worker(req, res) {
  return handleWorker(req, res);
}
