import type { TranscriptSegment } from "./analysis.js";

export function formatTimestamp(seconds: number) {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainder = safeSeconds % 60;
  const formatted = [minutes, remainder].map((value) => String(value).padStart(2, "0"));
  return hours > 0 ? `${String(hours).padStart(2, "0")}:${formatted.join(":")}` : formatted.join(":");
}

export function formatTranscriptText(segments: ReadonlyArray<Pick<TranscriptSegment, "start" | "text">>): string {
  return segments.map(({ start, text }) => `[${formatTimestamp(start)}] ${text}\n`).join("");
}
