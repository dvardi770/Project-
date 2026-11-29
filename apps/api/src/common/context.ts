import type { PrismaClient } from '@jewelry/db';
import type { CadStorage } from '@jewelry/shared/cad-storage';
import type { AppConfig } from '../config/env';
import type { Cache } from './cache';
import type { MarkupMatrixLoader } from './markupMatrix';

/** Everything a route needs, passed explicitly so tests can substitute parts. */
export interface AppDeps {
  db: PrismaClient;
  cache: Cache;
  config: AppConfig;
  markupMatrix: MarkupMatrixLoader;
  /** HTTP client used to call storefront platforms; replaceable in tests. */
  fetch?: typeof fetch;
  /** The design library's storage, for the 3D of rings added to the shop from it; null when not set up. */
  cadStorage?: CadStorage | null;
}
