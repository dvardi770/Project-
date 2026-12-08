/** Types for eternityCore.mjs (the ring lab is plain JavaScript; the worker imports this). */

/** A file that is not a whole eternity band; the message says why, in plain words. */
export class NotAnEternity extends Error {}

export interface ConvertedEternity {
  /** eternity.json's content: one stone's section of the band. */
  json: {
    format: 1;
    kind: 'eternity';
    label: string;
    /** Stones all the way round, as designed. */
    n: number;
    stone: { cut: string; width: number; length: number; top: number; bottom: number; pointed: boolean };
    pieces: { name: string; role: 'prong' | 'metal' | 'around' }[];
    /** Metal volume of the whole band (mm³). */
    volume: number;
  };
  /** eternity.b64.txt's content. */
  b64: string;
  /** Mesh data size in bytes. */
  bytes: number;
}

export function convertEternity(bytes: Uint8Array, options?: { label?: string; log?: (message: string) => void }): Promise<ConvertedEternity>;
