import { readFile } from 'node:fs/promises';

import { generateSharedCaCertificate } from '../../adapters/outbound/x509/shared.certificate-authority.adapter.js';

export async function loadClientCaCertificate(path?: string): Promise<Buffer> {
  return path ? readFile(path) : generateSharedCaCertificate();
}
