/** Types for eternity-fixture.mjs: a small eternity band made for tests, as a .3dm. */
export type Shape = { P: number[]; I: number[] };
export function loadRhino(): Promise<void>;
/** Inside radius of the rail and its tube's radius, mm. */
export const RAIL: number;
export const TUBE: number;
/** The stones' width, crown and table, and pavilion depth (positive), mm. */
export const STONE: number;
export const CROWN: number;
export const TABLE: number;
export const PAVILION: number;
/** The rail all the way round, as a mesh. */
export function rail(): Shape;
/** A .3dm file: metal on "Metal 01", stones on "Gem", as MatrixGold saves them. */
export function file3dm(metal: Shape[], gems: Shape[]): Uint8Array;
/** The band: n stones (sizes(i) wide) with their pavilions pavilion deep (negative: upside down). */
export function eternityBand(options?: { n?: number; sizes?: (i: number) => number; pavilion?: number }): Uint8Array;
