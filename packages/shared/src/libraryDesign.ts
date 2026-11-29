/**
 * A shop setting made from a ring in the design library keeps the state of its 3D in its design:
 *
 *   { cad: { version: null } }                      waiting for the worker to prepare its 3D
 *   { cad: { version: 1764000000000 } }              ready: the converted files are in CAD storage
 *   { cad: { version: null, error: "…" } }           its 3D could not be made
 *
 * The setting's cadId links it to the library file (never shown to shoppers). The API serves the
 * converted files at /builder/cad/<setting id>/<version>/ and tells the viewer where they are.
 */
export interface CadDesign {
  cad: { version: number | null; error?: string };
}

export const isCadDesign = (d: unknown): d is CadDesign =>
  !!d &&
  typeof d === 'object' &&
  !Array.isArray(d) &&
  typeof (d as { cad?: unknown }).cad === 'object' &&
  (d as { cad?: unknown }).cad !== null;
