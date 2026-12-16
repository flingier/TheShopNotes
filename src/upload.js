export async function readApiResult(response) {
  const header = response.headers?.get?.("content-type") || response.headers?.["content-type"] || "";
  const type = String(header).toLowerCase();
  let data = null;
  if (type.includes("json")) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    const message = data && typeof data.error === "string" && data.error ? data.error : "Request failed.";
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    const error = new Error("The server returned a page instead of data.");
    error.status = response.status || 502;
    throw error;
  }
  return data;
}

export async function api(path, options = {}) {
  const headers = { Accept: "application/json", ...(options.headers || {}) };
  if (options.body != null) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers,
  });
  return readApiResult(response);
}

function safeFileName(name) {
  const base = String(name || "video").split(/[/\\]/).pop();
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+/, "").replace(/^\.+/, "").slice(0, 80);
  return cleaned || "video.mp4";
}

function putFile(url, file, token, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText || "{}");
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new Error(data.error || "Upload failed."));
    };
    xhr.onerror = () => reject(new Error("Upload failed."));
    xhr.send(file);
  });
}

export async function uploadVideo({ file, projectId, role, onProgress }) {
  const mode = await api("/api/upload");
  if (mode.mode === "local") {
    const ticket = await api("/api/upload", {
      method: "POST",
      body: JSON.stringify({
        projectId,
        role,
        filename: file.name,
        contentType: file.type || "",
        size: file.size,
      }),
    });
    await putFile(ticket.uploadUrl, file, ticket.token, onProgress);
    return {
      pathname: ticket.pathname,
      filename: file.name,
      contentType: ticket.contentType,
      size: file.size,
    };
  }
  const { upload } = await import("@vercel/blob/client");
  const blob = await upload(`projects/${projectId}/${role}/${safeFileName(file.name)}`, file, {
    access: mode.access || "public",
    handleUploadUrl: "/api/upload",
    contentType: file.type || "video/mp4",
    clientPayload: JSON.stringify({ projectId, role }),
    onUploadProgress: (event) => onProgress?.(Math.round(event.percentage)),
  });
  return {
    pathname: blob.pathname,
    filename: file.name,
    contentType: blob.contentType || file.type || "video/mp4",
    size: file.size,
  };
}
