import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { END_SCREEN_SPEC, INTRO_SPEC, introTitleFontSize, introTitleText } from "../lib/intro.js";
import { ffmpegBin, findFont, probe, runProcess } from "./render.mjs";

const OPENING_CACHE = "opening-v1.mp4";
const END_SCREEN_CACHE = "endscreen-v1.mp4";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
export const defaultLogoPath = join(repoRoot, "public", "logo.jpg");
export const defaultFontPath = join(repoRoot, "worker", "fonts", "BarlowCondensed-SemiBold.ttf");

function preset() {
  const value = (process.env.FFMPEG_PRESET || "veryfast").trim();
  return value || "veryfast";
}

function filterPath(filePath) {
  return filePath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

function encodeArgs(filter, output, inputs) {
  return [
    "-y",
    ...inputs,
    "-filter_complex",
    filter,
    "-map",
    "[v]",
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    preset(),
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(INTRO_SPEC.fps),
    "-g",
    String(INTRO_SPEC.fps),
    output,
  ];
}

function cacheDirectory(cacheDir) {
  return cacheDir || join(process.env.INTRO_CACHE_DIR || tmpdir(), "shop-notes-intro-cache");
}

async function circleLogo(logoPath, dest) {
  await runProcess(ffmpegBin(), [
    "-y",
    "-i",
    logoPath,
    "-vf",
    "scale=900:900:force_original_aspect_ratio=increase,crop=900:900,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='clip((W/2-hypot(X-W/2\\,Y-H/2))*90\\,0\\,255)'",
    "-frames:v",
    "1",
    "-update",
    "1",
    dest,
  ]);
}

function openingFilter() {
  // The logo scales and fades in. A gold rule draws once the badge has settled.
  // Commas inside ffmpeg expressions are escaped so the filter graph does not split on them.
  return [
    "[0:v]format=rgba,drawgrid=w=48:h=48:t=1:c=0x2F6FA8@0.22,drawbox=x=84:y=0:w=2:h=ih:color=0xE0A33A@0.45:t=fill[bg]",
    "[1:v]format=rgba,fade=t=in:st=0.15:d=0.7:alpha=1,scale=w='500+140*min(1\\,max(0\\,(t-0.12)/0.85))':h='500+140*min(1\\,max(0\\,(t-0.12)/0.85))':eval=frame:flags=lanczos,format=rgba[logo]",
    "[2:v]format=rgba,scale=w='max(2\\,min(460\\,(t-1.05)*920))':h=8:eval=frame[bar]",
    "[bg][logo]overlay=x='(W-w)/2':y='(H-h)/2-24':format=auto[withlogo]",
    "[withlogo][bar]overlay=x='(W-w)/2':y=900:enable='gte(t\\,1.05)':format=auto,format=yuv420p[v]",
  ].join(";");
}

async function usableOpening(file) {
  if (!existsSync(file)) return false;
  try {
    const info = await probe(file);
    const video = (info.streams || []).find((stream) => stream.codec_type === "video");
    const duration = Number(info.format?.duration);
    const audio = (info.streams || []).some((stream) => stream.codec_type === "audio");
    return (
      !audio &&
      video?.codec_name === "h264" &&
      video.width === INTRO_SPEC.width &&
      video.height === INTRO_SPEC.height &&
      duration > INTRO_SPEC.openingSeconds - 0.2 &&
      duration < INTRO_SPEC.openingSeconds + 0.2
    );
  } catch {
    return false;
  }
}

// The opening takes the logo only. Title and cover never reach this step, so every project shares it.
export async function renderIntroOpening({ logoPath = defaultLogoPath, cacheDir } = {}) {
  if (!logoPath || !existsSync(logoPath)) {
    throw new Error("The Shop Notes logo was not found.");
  }
  const dir = cacheDirectory(cacheDir);
  await mkdir(dir, { recursive: true });
  const cached = join(dir, OPENING_CACHE);
  if (await usableOpening(cached)) return cached;

  const circle = join(dir, "logo-circle.png");
  if (!existsSync(circle)) await circleLogo(logoPath, circle);
  const partial = join(dir, `${OPENING_CACHE}.partial.mp4`);
  const seconds = String(INTRO_SPEC.openingSeconds);
  await runProcess(
    ffmpegBin(),
    encodeArgs(
      openingFilter(),
      partial,
      [
        "-f",
        "lavfi",
        "-i",
        `color=c=0x0c1830:s=${INTRO_SPEC.width}x${INTRO_SPEC.height}:r=${INTRO_SPEC.fps}:d=${seconds}`,
        "-loop",
        "1",
        "-framerate",
        String(INTRO_SPEC.fps),
        "-t",
        seconds,
        "-i",
        circle,
        "-f",
        "lavfi",
        "-i",
        `color=c=0xE0A33A:s=8x8:r=${INTRO_SPEC.fps}:d=${seconds}`,
      ],
    ),
  );
  await rename(partial, cached);
  return cached;
}

function resolveFont(fontPath) {
  if (fontPath && existsSync(fontPath)) return fontPath;
  if (existsSync(defaultFontPath)) return defaultFontPath;
  const fallback = findFont("title");
  if (fallback) return fallback;
  throw new Error("No font was found for the intro title. Keep worker/fonts/BarlowCondensed-SemiBold.ttf or install fonts-dejavu-core.");
}

export async function renderIntroEnding({ title, coverImage, workDir, fontPath }) {
  const text = introTitleText(title);
  if (!text) throw new Error("The intro needs a project name.");
  if (!coverImage || !existsSync(coverImage)) throw new Error("The intro needs a cover image.");
  await mkdir(workDir, { recursive: true });
  const font = resolveFont(fontPath);
  const titleFile = join(workDir, "intro-title.txt");
  await writeFile(titleFile, text);
  const output = join(workDir, "ending.mp4");
  const seconds = String(INTRO_SPEC.endingSeconds);
  const size = introTitleFontSize(title);
  const filter = [
    "[0:v]format=rgba,drawgrid=w=48:h=48:t=1:c=0x24548C@0.38,drawbox=x=84:y=0:w=3:h=ih:color=0x2F6FA8@0.8:t=fill[paper]",
    "[1:v]scale=1280:720:force_original_aspect_ratio=decrease,setsar=1[cover]",
    `[paper][cover]overlay=x='(W-w)/2':y='56+(720-h)/2':format=auto,drawtext=fontfile='${filterPath(font)}':textfile='${filterPath(titleFile)}':expansion=none:fontsize=${size}:fontcolor=0x172033:x=(w-text_w)/2:y=812,drawbox=x=(iw-420)/2:y=944:w=420:h=8:color=0xE0A33A:t=fill,format=yuv420p[v]`,
  ].join(";");
  await runProcess(
    ffmpegBin(),
    encodeArgs(filter, output, [
      "-f",
      "lavfi",
      "-i",
      `color=c=0xF7F3EA:s=${INTRO_SPEC.width}x${INTRO_SPEC.height}:r=${INTRO_SPEC.fps}:d=${seconds}`,
      "-loop",
      "1",
      "-framerate",
      String(INTRO_SPEC.fps),
      "-t",
      seconds,
      "-i",
      coverImage,
    ]),
  );
  return output;
}

// Template inputs are the project title and the cover drawing. The opening segment is shared.
export async function renderIntroVideo({ title, coverImage, workDir, logoPath, fontPath, cacheDir } = {}) {
  if (!workDir) throw new Error("The intro render needs a work directory.");
  await mkdir(workDir, { recursive: true });
  const opening = await renderIntroOpening({ logoPath, cacheDir });
  const ending = await renderIntroEnding({ title, coverImage, workDir, fontPath });
  const output = join(workDir, "intro.mp4");
  await runProcess(ffmpegBin(), [
    "-y",
    "-i",
    opening,
    "-i",
    ending,
    "-filter_complex",
    `[0:v][1:v]xfade=transition=fade:duration=${INTRO_SPEC.fadeSeconds}:offset=${INTRO_SPEC.openingSeconds - INTRO_SPEC.fadeSeconds},format=yuv420p[v]`,
    "-map",
    "[v]",
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    preset(),
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(INTRO_SPEC.fps),
    "-g",
    String(INTRO_SPEC.fps),
    "-movflags",
    "+faststart",
    output,
  ]);
  return {
    output,
    opening,
    log: "opening\nending\nxfade",
  };
}

const END_SCREEN_LINES = {
  thanks: "THANKS FOR WATCHING",
  handle: "@TheShopNotes",
  subscribe: "Subscribe for the next build.",
};

function endScreenFilter(font, thanksFile, handleFile, subscribeFile) {
  const fontFile = filterPath(font);
  const thanks = filterPath(thanksFile);
  const handle = filterPath(handleFile);
  const subscribe = filterPath(subscribeFile);
  return [
    "[0:v]format=rgba,drawgrid=w=48:h=48:t=1:c=0x2F6FA8@0.22,drawbox=x=84:y=0:w=2:h=ih:color=0xE0A33A@0.45:t=fill[bg]",
    "[1:v]format=rgba,fade=t=in:st=0.08:d=0.45:alpha=1,scale=w='220+80*min(1\\,max(0\\,(t-0.05)/0.5))':h='220+80*min(1\\,max(0\\,(t-0.05)/0.5))':eval=frame:flags=lanczos,format=rgba[logo]",
    "[2:v]format=rgba,scale=w='max(2\\,min(420\\,(t-0.55)*1050))':h=8:eval=frame[bar]",
    "[bg][logo]overlay=x='(W-w)/2':y='360-h/2':format=auto[withlogo]",
    `[withlogo][bar]overlay=x='(W-w)/2':y=690:enable='gte(t\\,0.55)':format=auto[withbar]`,
    `[withbar]drawtext=fontfile='${fontFile}':textfile='${thanks}':expansion=none:fontsize=84:fontcolor=0xF4EFE4:alpha='if(lt(t\\,0.28)\\,0\\,min(1\\,(t-0.28)/0.4))':x=(w-text_w)/2:y=560,drawtext=fontfile='${fontFile}':textfile='${handle}':expansion=none:fontsize=42:fontcolor=0xE0A33A:alpha='if(lt(t\\,0.72)\\,0\\,min(1\\,(t-0.72)/0.35))':x=(w-text_w)/2:y=730,drawtext=fontfile='${fontFile}':textfile='${subscribe}':expansion=none:fontsize=36:fontcolor=0xF4EFE4:alpha='if(lt(t\\,0.9)\\,0\\,min(1\\,(t-0.9)/0.35))':x=(w-text_w)/2:y=800,format=yuv420p[v]`,
  ].join(";");
}

async function usableEndScreen(file) {
  if (!existsSync(file)) return false;
  try {
    const info = await probe(file);
    const video = (info.streams || []).find((stream) => stream.codec_type === "video");
    const duration = Number(info.format?.duration);
    const audio = (info.streams || []).some((stream) => stream.codec_type === "audio");
    return (
      !audio &&
      video?.codec_name === "h264" &&
      video.width === END_SCREEN_SPEC.width &&
      video.height === END_SCREEN_SPEC.height &&
      duration > END_SCREEN_SPEC.duration - 0.15 &&
      duration < END_SCREEN_SPEC.duration + 0.15
    );
  } catch {
    return false;
  }
}

// The same card for every project. The full render adds a silent audio track when it concatenates.
export async function renderEndScreen({ logoPath = defaultLogoPath, fontPath, cacheDir } = {}) {
  if (!logoPath || !existsSync(logoPath)) throw new Error("The Shop Notes logo was not found.");
  const dir = cacheDirectory(cacheDir);
  await mkdir(dir, { recursive: true });
  const cached = join(dir, END_SCREEN_CACHE);
  if (await usableEndScreen(cached)) return cached;

  const circle = join(dir, "logo-circle.png");
  if (!existsSync(circle)) await circleLogo(logoPath, circle);
  const thanksFile = join(dir, "end-thanks.txt");
  const handleFile = join(dir, "end-handle.txt");
  const subscribeFile = join(dir, "end-subscribe.txt");
  await writeFile(thanksFile, END_SCREEN_LINES.thanks);
  await writeFile(handleFile, END_SCREEN_LINES.handle);
  await writeFile(subscribeFile, END_SCREEN_LINES.subscribe);
  const partial = join(dir, `${END_SCREEN_CACHE}.partial.mp4`);
  const seconds = String(END_SCREEN_SPEC.duration);
  await runProcess(
    ffmpegBin(),
    encodeArgs(
      endScreenFilter(resolveFont(fontPath), thanksFile, handleFile, subscribeFile),
      partial,
      [
        "-f",
        "lavfi",
        "-i",
        `color=c=0x0c1830:s=${END_SCREEN_SPEC.width}x${END_SCREEN_SPEC.height}:r=${END_SCREEN_SPEC.fps}:d=${seconds}`,
        "-loop",
        "1",
        "-framerate",
        String(END_SCREEN_SPEC.fps),
        "-t",
        seconds,
        "-i",
        circle,
        "-f",
        "lavfi",
        "-i",
        `color=c=0xE0A33A:s=8x8:r=${END_SCREEN_SPEC.fps}:d=${seconds}`,
      ],
    ),
  );
  await rename(partial, cached);
  return cached;
}

const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly && process.argv.includes("--end-screen")) {
  const file = await renderEndScreen();
  console.log(file);
}
