/** Small file helpers shared by the UI and the store (downloads, upload validation). */

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const ALLOWED_MIME =
  /^(image\/(png|jpe?g|webp|gif|bmp|tiff?)|application\/pdf|text\/plain|text\/markdown|text\/csv)$/i;
const ALLOWED_EXTENSION = /\.(pdf|png|jpe?g|webp|gif|bmp|tiff?|txt|md|csv)$/i;

/** The same type rules apply to uploads and to attachments arriving in a backup. */
export function isAllowedFileName(name: string): boolean {
  return ALLOWED_EXTENSION.test(name);
}

export function isAllowedMime(mime: string): boolean {
  // An absent or generic type is how browsers report some files; such blobs are never
  // rendered as a document, so they cannot execute anything.
  return !mime || mime === "application/octet-stream" || ALLOWED_MIME.test(mime);
}

/**
 * Upload allowlist, enforced again at the storage boundary. The file is only ever
 * stored and previewed by type, never executed. A declared type that is not on the
 * list is rejected even when the extension looks harmless (e.g. HTML renamed to .pdf).
 */
export function isAllowedUpload(file: File): boolean {
  return isAllowedFileName(file.name) && isAllowedMime(file.type);
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeDownloadName(fileName);
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * A stored document's file name is user-supplied (and may arrive in a backup), so it is never
 * handed to the download machinery as a path: strip directory separators, control characters and
 * a leading dot, and keep it short. The download must not be able to name a file outside the
 * browser or desktop shell's download location.
 */
export function safeDownloadName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_")
    .replace(/^\.+/, "_")
    .trim()
    .slice(0, 180);
  return /[A-Za-z0-9]/.test(cleaned) ? cleaned : "lifeadmin-document";
}

export function readTextFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.readAsText(file);
  });
}
