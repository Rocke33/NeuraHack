import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const BACKEND_ROOT = path.resolve(__dirname, '../..');
export const AQUASENSE_ROOT = path.resolve(BACKEND_ROOT, '..');
export const DATA_PACK_DIR = process.env.DATA_PACK_DIR || path.resolve(AQUASENSE_ROOT, 'Data_Pack');
export const SAMPLES_DIR = path.join(DATA_PACK_DIR, 'samples');
export const SCENARIOS_DIR = path.join(DATA_PACK_DIR, 'scenarios');
export const SCHEMAS_DIR = path.join(DATA_PACK_DIR, 'schemas');
export const FRONTEND_DIST_DIR = path.resolve(AQUASENSE_ROOT, 'frontend/dist');
export const LOCAL_SQLITE_PATH = process.env.SQLITE_PATH || path.resolve(BACKEND_ROOT, 'data/aquasense.db');

export const PORT = Number(process.env.PORT || 4000);
export const HOST = process.env.HOST || '0.0.0.0';
export const DATABASE_URL = process.env.DATABASE_URL || '';
export const DEFAULT_EVAL_TS = process.env.AQUASENSE_EVAL_TS || '2025-12-01T18:00:00Z';

export const MODEL_VERSION = 'aquasense-cpu-v2.0.0';
export const POLICY_VERSION = 'fusion-policy-v2.1.0';
export const CORS_ORIGINS = (process.env.CORS_ORIGINS || '*').split(',').map((s) => s.trim());
