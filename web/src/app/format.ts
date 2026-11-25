// Text formats used across the Live solver (design handoff README §Components). PFOLD-DOM-014.
import { parseSequence } from "../solver/input";
import type { PanelStatus } from "./race";

export function fmtInt(x: number): string {
  return Math.round(x).toLocaleString("en-US");
}

/** Estimated duration for the effort control: "under 1 s", "≈ 12 s", "≈ 2 min". */
export function fmtDuration(seconds: number): string {
  if (seconds < 1) return "under 1 s";
  if (Math.round(seconds) < 60) return `≈ ${String(Math.round(seconds))} s`;
  return `≈ ${String(Math.round(seconds / 60))} min`;
}

export function fmtSeconds(seconds: number): string {
  return `${seconds.toFixed(1)} s`;
}

export function fmtElapsed(status: PanelStatus, seconds: number): string {
  const s = fmtSeconds(seconds);
  if (status === "running") return s;
  if (status === "cancelled") return `Stopped at ${s}`;
  if (status === "error") return `Failed after ${s}`;
  return `Done in ${s}`;
}

/** Axis label for an evaluation count: 999, 2.5k, 5k, 120k. */
export function fmtEvalTick(x: number): string {
  if (x < 1000) return String(x);
  return `${(x / 1000).toFixed(x % 1000 === 0 ? 0 : 1).replace(/\.0$/, "")}k`;
}

export function contactsText(contacts: number | null, status: PanelStatus): string {
  if (status === "error") return "No result";
  if (contacts === null) return status === "running" ? "No valid fold yet" : "No valid fold found";
  return `${String(contacts)} H–H contact${contacts === 1 ? "" : "s"}`;
}

/** Stats next to the "Sequence" label: "n = 20 · 10 H · 10 P", "n = 0" or "12 characters". */
export function residueStats(text: string): string {
  const stripped = text.replace(/\s+/g, "");
  if (stripped.length === 0) return "n = 0";
  const parsed = parseSequence(text);
  if (!parsed.ok) return `${String(stripped.length)} character${stripped.length === 1 ? "" : "s"}`;
  const h = (parsed.sequence.match(/H/g) ?? []).length;
  return `n = ${String(parsed.sequence.length)} · ${String(h)} H · ${String(parsed.sequence.length - h)} P`;
}
