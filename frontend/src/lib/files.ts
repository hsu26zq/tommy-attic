"use client";
import { LOCAL, supabase } from "./supabase";

// Files live in the private Supabase "files" bucket. Notes store "sb://files/<path>",
// and a short-lived link is created whenever a file is shown.
const PREFIX = "sb://files/";

async function shrinkImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/gif" || file.type === "image/svg+xml") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, "image/webp", 0.82));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".webp", { type: "image/webp" });
  } catch {
    return file;
  }
}

// Self-hosted: files go to the app's own encrypted store and are referenced as "ta://files/<id>"
const LOCAL_PREFIX = "ta://files/";

async function localToken() {
  return (await supabase().auth.getSession()).data.session?.access_token ?? "";
}

export async function uploadFile(original: File): Promise<string> {
  const file = await shrinkImage(original);
  if (LOCAL) {
    const res = await fetch("/api/files", {
      method: "POST",
      headers: { Authorization: `Bearer ${await localToken()}`, "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
      body: file,
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error ?? "Upload failed");
    return j.url as string;
  }
  const safe = file.name.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(-80);
  const path = `${crypto.randomUUID()}-${safe}`;
  const { error } = await supabase().storage.from("files").upload(path, file, { contentType: file.type });
  if (error) throw new Error(error.message.includes("exceeded") ? "File is over the 50 MB limit" : error.message);
  return PREFIX + path;
}

export async function resolveFileUrl(url: string): Promise<string> {
  if (url.startsWith(LOCAL_PREFIX)) {
    const res = await fetch(`/api/files/${url.slice(LOCAL_PREFIX.length)}/link`, { headers: { Authorization: `Bearer ${await localToken()}` } });
    const j = await res.json().catch(() => ({}));
    return res.ok ? (j.url as string) : url;
  }
  if (!url.startsWith(PREFIX)) return url;
  const { data, error } = await supabase().storage.from("files").createSignedUrl(url.slice(PREFIX.length), 60 * 60);
  if (error || !data) return url;
  return data.signedUrl;
}
