/** Types for convertCore.mjs (the ring lab is plain JavaScript; the worker imports this). */
export interface ConvertEntry {
  /** The .3dm file. */
  bytes: Uint8Array;
  label: string;
  /** Names shown for the ring's head and shank. */
  head: string;
  shank: string;
}

export interface Converted {
  /** rings.json's content. */
  json: { format: number; rings: unknown[] };
  /** rings.b64.txt's content. */
  b64: string;
  /** Mesh data size in bytes. */
  bytes: number;
}

export function convertRings(entries: ConvertEntry[], options?: { log?: (message: string) => void }): Promise<Converted>;
