import { handleUploadRoute } from "../lib/upload-http.js";

export default function upload(req, res) {
  return handleUploadRoute(req, res);
}
