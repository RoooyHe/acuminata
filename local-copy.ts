"use strict";

import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { manifestReferences, rewriteManifest } from "./media-manifest.ts";
import { isManifestResponse } from "./media-proxy.ts";

export function archiveName(url: any, kind: any) {
  let extension = path.extname(new URL(url).pathname).toLowerCase();
  if (!/^\.[a-z0-9]{1,8}$/.test(extension)) {
    extension = kind === "playlist" ? ".m3u8" : ".bin";
  }
  const hash = crypto.createHash("sha256").update(url).digest("hex");
  return hash + extension;
}

export const attr = (line: string, name: string) =>
  new RegExp("(?:^|[:,])" + name + '="([^"]+)"').exec(line)?.[1];

// Use the same variant and associated audio for the player download and local remux.
export function playbackManifest(raw:string,baseUrl:string){
    const lines = rewriteManifest(raw, { baseUrl, proxyUrl: (u) => u })
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const variants = lines
      .flatMap((l, i) =>
        l.startsWith("#EXT-X-STREAM-INF:")
          ? [
              {
                bandwidth: Number(/(?:[:,])BANDWIDTH=(\d+)/.exec(l)?.[1] || 0),
                group: attr(l, "AUDIO"),
                url: lines[i + 1],
              },
            ]
          : [],
      )
      .sort((a, b) => b.bandwidth - a.bandwidth);

    const best=variants[0];
    const tracks=best?.group ? lines.filter(l=>l.startsWith("#EXT-X-MEDIA:")&&l.includes("TYPE=AUDIO")&&attr(l,"GROUP-ID")===best.group):[];
    const selected=tracks.find(l=>l.includes("DEFAULT=YES"))||tracks[0];
    return {lines,variant:best?.url,track:selected&&attr(selected,"URI")};
}

/**
 * Save a raw HLS tree. The injected fetch keeps transport policy outside this module.
 * @param {{sourceUrl: string, directory: string, fetch: (url: string) => Promise<{status: number, headers: Object, body: Buffer, finalUrl: string}>}} opts
 */
async function saveMediaCopy({ sourceUrl, directory, fetch, playbackOnly=false }: any) {
  let repairing = false;
  try {
    const metadata = JSON.parse(await fs.readFile(path.join(directory, "source.json"), "utf8"));
    return { directory, sourceUrl: metadata.sourceUrl, reused: true };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    try {
      repairing = (await fs.stat(directory)).isDirectory();
    } catch (statError) {
      if (statError.code !== "ENOENT") throw statError;
    }
  }

  const temporary = repairing ? directory : `${directory}.tmp`;
  if (!repairing) await fs.rm(temporary, { recursive: true, force: true });
  await fs.mkdir(temporary, { recursive: true });
  const seen = new Set();
  let fileCount = 0;
  const redirects: Record<string, string> = {};

  async function download(url: any, kind: any, root = false) {
    if (seen.has(url)) return;
    seen.add(url);
    const response = await fetch(url);
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Media fetch failed with status ${response.status}: ${url}`);
    }

    if (!response.body.length) throw new Error("视频分片为空，下载未完成");
    const manifest =
      isManifestResponse(response.headers) ||
      response.body.subarray(0, 16).toString("utf8").trimStart().startsWith("#EXTM3U");
    const text = manifest ? response.body.toString("utf8").replace(/^\uFEFF/, "") : "";
    if (manifest && !text.startsWith("#EXTM3U")) throw new Error("无效的视频清单");
    if (manifest && response.finalUrl && response.finalUrl !== url)
      redirects[url] = response.finalUrl;
    const actualKind = manifest ? "playlist" : kind;
    const filename =
      root && manifest
        ? path.join(temporary, "index.m3u8")
        : path.join(
            temporary,
            manifest ? "manifests" : actualKind === "file" ? "files" : "segments",
            archiveName(url, actualKind),
          );
    await fs.mkdir(path.dirname(filename), { recursive: true });
    await fs.writeFile(filename, response.body);
    fileCount++;

    if (!manifest) return;
    const base=response.finalUrl || url;
    let selected=text;
    if(playbackOnly){
      const {lines,variant,track}=playbackManifest(text,base);
      if(variant){
        await download(variant,"playlist");
        if(track)await download(track,"playlist");
        return;
      }
      selected=lines.join("\n");
    }
    for (const ref of manifestReferences(selected, base)) {
      await download(ref.url, ref.kind);
    }
  }

  try {
    await download(sourceUrl, "segment", true);
    await fs.writeFile(
      path.join(temporary, "source.json"),
      JSON.stringify({ sourceUrl, ...(Object.keys(redirects).length ? { redirects } : {}) }),
    );
    if (!repairing) await fs.rename(temporary, directory);
    return { directory, sourceUrl, reused: false, fileCount };
  } catch (error) {
    if (!repairing) await fs.rm(temporary, { recursive: true, force: true });
    throw error;
  }
}

export { saveMediaCopy };
