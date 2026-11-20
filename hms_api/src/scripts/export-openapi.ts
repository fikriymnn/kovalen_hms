/**
 * Menulis spesifikasi OpenAPI ke packages/api_contract/openapi.json
 * (sumber generate client Dart untuk hms_app).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildOpenApiDocument } from '../core/openapi/document.js';

const target = new URL('../../../packages/api_contract/openapi.json', import.meta.url);
mkdirSync(new URL('.', target), { recursive: true });
writeFileSync(target, JSON.stringify(buildOpenApiDocument(), null, 2) + '\n');
process.stdout.write(`OpenAPI ditulis ke ${target.pathname}\n`);
