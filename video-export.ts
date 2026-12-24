import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import ffmpeg from "ffmpeg-static";
import { archiveName, playbackManifest, attr } from "./local-copy.ts";

export function videoFilename(title: string) {
  let base = String(title || "")
    .normalize("NFC")
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[ .]+$/, "")
    .replace(/\.(m3u8|mp4)$/i, "");
  base = base
    .slice(0, 120)
    .replace(/[\ud800-\udbff]$/, "")
    .replace(/[ .]+$/, "");
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base)) base = "_" + base;
  return (base || "视频") + ".mp4";
}

async function publish(temp: string, filename: string) {
  const base = filename.replace(/\.mp4$/i, "");
  for (let n = 0; n < 10000; n++) {
    const target = base + (n ? " (" + n + ")" : "") + ".mp4";
    try {
      await fs.link(temp, target);
      return target;
    } catch (err) {
      if (err.code === "EEXIST") continue;
      if (!["EXDEV", "ENOTSUP", "EPERM", "ENOSYS", "EINVAL"].includes(err.code)) throw err;
      try {
        await fs.copyFile(temp, target, fs.constants.COPYFILE_EXCL);
        return target;
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
      }
    }
  }
  throw new Error("同名文件太多，请换一个文件名");
}

// Only locally generated names are passed to ffmpeg. Do not let a remote
// playlist supply a file path, protocol, command argument or nested manifest.
async function inputsFor(directory: string, stage: string) {
  const { sourceUrl, redirects = {} } = JSON.parse(
    await fs.readFile(path.join(directory, "source.json"), "utf8"),
  );
  let index = 0;
  const links = new Map<string, string>();
  async function link(url: string, kind: string, extension: string) {
    const key = kind + ":" + url;
    if (links.has(key)) return links.get(key)!;
    const file = path.join(
      directory,
      kind === "file" ? "files" : "segments",
      archiveName(url, kind),
    );
    const name = "part-" + ++index + extension;
    const dest = path.join(stage, name);
    try {
      await fs.link(file, dest);
    } catch (e) {
      if (e.code === "ENOENT") throw new Error("本地视频分片缺失，请重新下载");
      await fs.copyFile(file, dest, fs.constants.COPYFILE_EXCL);
    }
    links.set(key, name);
    return name;
  }
  try {
    await fs.access(path.join(directory, "index.m3u8"));
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
    return [await link(sourceUrl, "segment", ".mp4")];
  }
  async function playlist(url: string, depth = 0, audio = false): Promise<string[]> {
    if (depth > 5) throw new Error("视频清单嵌套过深");
    const file = depth
      ? path.join(directory, "manifests", archiveName(url, "playlist"))
      : path.join(directory, "index.m3u8");
    const raw = (await fs.readFile(file, "utf8")).trimStart();
    if (!raw.startsWith("#EXTM3U")) throw new Error("无法识别视频清单");
    const baseUrl = redirects[url] || url;
    const {lines,variant,track}=playbackManifest(raw,baseUrl);
    if(variant){
      const result=await playlist(variant,depth+1,audio);
      if(!audio && track && result.length===1) result.push(...await playlist(track,depth+1,true));
      return result;
    }
    const out = ["#EXTM3U", "#EXT-X-VERSION:7"];
    let segments = 0,
      fragmented = false;
    for (const line of lines) {
      if (
        /^#EXT-X-(?:TARGETDURATION|MEDIA-SEQUENCE):\d+$/.test(line) ||
        /^#EXT-X-BYTERANGE:\d+(?:@\d+)?$/.test(line) ||
        line === "#EXT-X-DISCONTINUITY"
      )
        out.push(line);
      else if (line.startsWith("#EXTINF:")) {
        const duration = /^#EXTINF:(\d+(?:\.\d+)?)/.exec(line)?.[1];
        if (!duration) throw new Error("视频分片时长无效");
        out.push("#EXTINF:" + duration + ",");
      } else if (line.startsWith("#EXT-X-MAP:")) {
        const uri = attr(line, "URI");
        if (!uri) throw new Error("缺少初始化分片");
        const range = attr(line, "BYTERANGE");
        if (range && !/^\d+(?:@\d+)?$/.test(range)) throw new Error("初始化分片范围无效");
        out.push(
          '#EXT-X-MAP:URI="' +
            (await link(uri, "file", ".mp4")) +
            '"' +
            (range ? ',BYTERANGE="' + range + '"' : ""),
        );
        fragmented = true;
      } else if (line.startsWith("#EXT-X-KEY:")) {
        if (/^#EXT-X-KEY:METHOD=NONE(?:,|$)/.test(line)) {
          out.push("#EXT-X-KEY:METHOD=NONE");
          continue;
        }
        const uri = attr(line, "URI"),
          iv = /(?:[:,])IV=(0x[\da-f]{1,32})(?:,|$)/i.exec(line)?.[1];
        if (
          !uri ||
          !/(?:[:,])METHOD=AES-128(?:,|$)/.test(line) ||
          !["identity", undefined].includes(attr(line, "KEYFORMAT"))
        )
          throw new Error("此视频的加密格式不支持导出");
        out.push(
          '#EXT-X-KEY:METHOD=AES-128,URI="' +
            (await link(uri, "file", ".key")) +
            '"' +
            (iv ? ",IV=" + iv : ""),
        );
      } else if (!line.startsWith("#")) {
        if (!/^https?:\/\//i.test(line)) throw new Error("无效的视频分片地址");
        out.push(await link(line, "segment", fragmented ? ".m4s" : audio ? ".aac" : ".ts"));
        segments++;
      }
    }
    if (!segments) throw new Error("没有可合并的视频分片");
    const name = audio ? "audio.m3u8" : "video.m3u8";
    await fs.writeFile(path.join(stage, name), out.join("\n") + "\n#EXT-X-ENDLIST\n");
    return [name];
  }
  return playlist(sourceUrl);
}

export async function exportMp4(directory: string, filename: string) {
  if (!ffmpeg) throw new Error("当前系统没有可用的 FFmpeg");
  const binary = ffmpeg.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
  const stage = await fs.mkdtemp(path.join(directory, "merge-"));
  const temp = path.join(path.dirname(filename), ".acuminata-" + randomUUID() + ".mp4");
  try {
    const inputs = await inputsFor(directory, stage);
    const args = ["-hide_banner", "-nostdin", "-loglevel", "error", "-progress", "pipe:1", "-n"];
    for (const input of inputs) {
      args.push(
        "-protocol_whitelist",
        "file,crypto",
        "-format_whitelist",
        "hls,mpegts,mov,aac,mp3,matroska,webm",
        "-i",
        input,
      );
    }
    args.push(
      "-map",
      "0:v:0",
      "-map",
      inputs.length > 1 ? "1:a:0" : "0:a:0?",
      "-map_metadata",
      "-1",
      "-c",
      "copy",
      "-movflags",
      "+faststart",
      "-f",
      "mp4",
      temp,
    );
    await new Promise<void>((resolve, reject) => {
      const proc = spawn(binary, args, {
        cwd: stage,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let error = "",
        progress = "";
      proc.stdout.on("data", (buf) => {
        progress = (progress + buf.toString()).slice(-2048);
      });
      proc.stderr.on("data", (buf) => {
        error = (error + buf.toString()).slice(-1500);
      });
      proc.once("error", () => reject(new Error("无法启动 FFmpeg，请检查应用安装")));
      proc.once("close", (code) => {
        if (code === 0 && /(?:^|\n)out_time_us=[1-9]\d*/.test(progress)) return resolve();
        reject(
          new Error(
            error.includes("No space left")
              ? "磁盘空间不足"
              : "视频合并失败，请检查分片是否完整或编码是否支持 MP4",
          ),
        );
      });
    });
    const size = (await fs.stat(temp)).size;
    if (size < 128) throw new Error("没有生成有效的视频文件");
    const file = await publish(temp, filename);
    return { file, size };
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
    await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}
