import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { titleCardSeconds } from "../lib/render-plan.js";
import { layoutTitleCard } from "./title-card.mjs";

export function ffmpegBin() {
  return process.env.FFMPEG_PATH || "ffmpeg";
}

export function ffprobeBin() {
  return process.env.FFPROBE_PATH || "ffprobe";
}

function preset() {
  const value = (process.env.FFMPEG_PRESET || "veryfast").trim();
  return value || "veryfast";
}

export function runProcess(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      if (stderr.length > 200_000) stderr = stderr.slice(-200_000);
    });
    child.on("error", (error) => {
      if (error.code === "ENOENT") reject(new Error(`${cmd} was not found.`));
      else reject(error);
    });
    child.on("close", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd} failed (${code})\n${stderr.slice(-4000)}`));
    });
  });
}

export async function probe(file) {
  const { stdout } = await runProcess(ffprobeBin(), [
    "-v",
    "error",
    "-show_entries",
    "format=duration:stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate,channels",
    "-of",
    "json",
    file,
  ]);
  return JSON.parse(stdout);
}

function filterPath(filePath) {
  return filePath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

const bundledFonts = join(dirname(fileURLToPath(import.meta.url)), "fonts");

export function findFont(kind) {
  const fromEnv = kind === "subtitle" ? process.env.SUBTITLE_FONT_FILE : process.env.FONT_FILE;
  const preferred =
    kind === "subtitle"
      ? [
          join(bundledFonts, "Barlow-Regular.ttf"),
          "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
          "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        ]
      : [
          join(bundledFonts, "BarlowCondensed-Bold.ttf"),
          "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
          "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        ];
  for (const file of [fromEnv, ...preferred, "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"]) {
    if (file && existsSync(file)) return file;
  }
  return null;
}

// Preview renders carry a red "PREVIEW" ribbon across the top-right corner of
// every frame. It is drawn once as a transparent PNG and overlaid on each
// segment while that segment is encoded anyway, so the final join stays a copy.
export const RIBBON_INSET = 140;

export async function writePreviewRibbon(workDir) {
  const font = findFont("title");
  if (!font) throw new Error("No font was found for the preview ribbon. Set FONT_FILE.");
  const label = join(workDir, "ribbon.txt");
  await writeFile(label, "PREVIEW");
  const dest = join(workDir, "ribbon.png");
  await runProcess(ffmpegBin(), [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "color=c=0xC8102E:s=640x80,format=rgba",
    "-vf",
    `drawtext=fontfile='${filterPath(font)}':textfile='${filterPath(label)}':expansion=none:fontsize=54:fontcolor=white:x=(w-text_w)/2:y=(h-text_h)/2,rotate=PI/4:ow=hypot(iw\\,ih):oh=ow:c=none`,
    "-frames:v",
    "1",
    dest,
  ]);
  return dest;
}

function ribbonOverlay(input, output) {
  return `${input}[ribbon]overlay=x=W-${RIBBON_INSET}-overlay_w/2:y=${RIBBON_INSET}-overlay_h/2:eof_action=repeat${output}`;
}

async function writeTitle(segment, dest, seconds, ribbon = null) {
  const font = findFont("title");
  const descriptionFont = findFont("subtitle") || font;
  if (!font) throw new Error("No font was found for title cards. Set FONT_FILE.");
  const layout = layoutTitleCard({ title: segment.title, description: segment.subtitle });
  const filters = [];
  for (let index = 0; index < layout.lines.length; index += 1) {
    const line = layout.lines[index];
    const file = join(dirname(dest), `${segment.label}-line-${index}.txt`);
    await writeFile(file, line.text);
    const fontFile = line.role === "title" ? font : descriptionFont;
    filters.push(
      `drawtext=fontfile='${filterPath(fontFile)}':textfile='${filterPath(file)}':expansion=none:fontsize=${line.size}:fontcolor=0xF4EFE4:x=(w-text_w)/2:y=${line.y}`,
    );
  }
  const { rule } = layout;
  filters.push(`drawbox=x=(iw-${rule.width})/2:y=${rule.y}:w=${rule.width}:h=${rule.height}:color=0xE0A33A:t=fill`);
  const graph = ribbon
    ? `[0:v]${filters.join(",")}[card];[2:v]format=rgba[ribbon];${ribbonOverlay("[card]", ",format=yuv420p[v]")}`
    : `[0:v]${filters.join(",")},format=yuv420p[v]`;
  await runProcess(ffmpegBin(), [
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=0x0c1830:s=1920x1080:r=30:d=${seconds}`,
    "-f",
    "lavfi",
    "-i",
    "anullsrc=channel_layout=stereo:sample_rate=48000",
    ...(ribbon ? ["-i", ribbon] : []),
    "-filter_complex",
    graph,
    "-map",
    "[v]",
    "-map",
    "1:a",
    "-t",
    String(seconds),
    "-shortest",
    "-c:v",
    "libx264",
    "-preset",
    preset(),
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-r",
    "30",
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-f",
    "mpegts",
    dest,
  ]);
}

async function normalizeVideo(source, dest, ribbon = null) {
  const info = await probe(source);
  const probed = Number(info.format?.duration);
  const duration = Number.isFinite(probed) && probed > 0 ? probed : 1;
  const hasAudio = (info.streams || []).some((stream) => stream.codec_type === "audio");
  const videoFilter =
    "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x0c1830,fps=30,format=yuv420p,setsar=1";
  const args = ["-y", "-i", source];
  const audioRef = hasAudio ? "[0:a]" : "[1:a]";
  if (!hasAudio) {
    args.push("-f", "lavfi", "-t", String(duration), "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
  }
  let video = `[0:v]${videoFilter}[v]`;
  if (ribbon) {
    const ribbonIndex = hasAudio ? 1 : 2;
    args.push("-i", ribbon);
    video = `[0:v]${videoFilter}[base];[${ribbonIndex}:v]format=rgba[ribbon];${ribbonOverlay("[base]", ",format=yuv420p,setsar=1[v]")}`;
  }
  args.push(
    "-filter_complex",
    `${video};${audioRef}aformat=sample_fmts=fltp:channel_layouts=stereo,aresample=48000,apad[a]`,
    "-map",
    "[v]",
    "-map",
    "[a]",
    "-t",
    String(duration),
    "-c:v",
    "libx264",
    "-preset",
    preset(),
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-r",
    "30",
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-f",
    "mpegts",
    dest,
  );
  await runProcess(ffmpegBin(), args);
}

export async function renderSegments({
  segments,
  resolveVideo,
  resolveEndScreen,
  workDir,
  seconds = titleCardSeconds(),
  previewRibbon = false,
}) {
  if (!Array.isArray(segments) || segments.length < 2) {
    throw new Error("The render plan is missing its intro or ending.");
  }
  await mkdir(workDir, { recursive: true });
  const parts = [];
  const notes = [];
  const ribbon = previewRibbon ? await writePreviewRibbon(workDir) : null;
  if (ribbon) notes.push("preview ribbon on every frame");
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    const dest = join(workDir, `seg-${String(index).padStart(3, "0")}.ts`);
    if (segment.type === "title") {
      await writeTitle(segment, dest, seconds, ribbon);
      notes.push(`title card: ${segment.title}`);
    } else if (segment.type === "video" && segment.pathname) {
      const source = await resolveVideo(segment.pathname, index);
      await normalizeVideo(source, dest, ribbon);
      notes.push(`video: ${segment.label || segment.pathname}`);
    } else if (segment.type === "endscreen") {
      if (typeof resolveEndScreen !== "function") throw new Error("The end screen is not available.");
      const source = await resolveEndScreen();
      await normalizeVideo(source, dest, ribbon);
      notes.push("end screen");
    } else {
      throw new Error("The render plan has a segment without a video.");
    }
    parts.push(dest);
  }
  const listFile = join(workDir, "concat.txt");
  const list = parts.map((file) => `file '${file.replace(/'/g, "'\\''")}'`).join("\n");
  await writeFile(listFile, `${list}\n`);
  const output = join(workDir, "output.mp4");
  try {
    await runProcess(ffmpegBin(), [
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      listFile,
      "-c",
      "copy",
      "-bsf:a",
      "aac_adtstoasc",
      "-movflags",
      "+faststart",
      output,
    ]);
  } catch (error) {
    notes.push(`concat copy failed, re-encoding: ${error instanceof Error ? error.message.split("\n")[0] : "unknown"}`);
    await runProcess(ffmpegBin(), [
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      listFile,
      "-c:v",
      "libx264",
      "-preset",
      preset(),
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      "-r",
      "30",
      "-c:a",
      "aac",
      "-ar",
      "48000",
      "-ac",
      "2",
      "-movflags",
      "+faststart",
      output,
    ]);
  }
  return { output, log: notes.join("\n") };
}
