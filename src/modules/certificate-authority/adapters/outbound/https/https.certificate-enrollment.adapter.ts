import { request } from 'node:https';

import { z } from 'zod';

import type { CertificateEnrollmentOutboundPort } from '../../../app/ports/outbound/certificate-enrollment.outbound.port.js';

export class HttpsCertificateEnrollmentAdapter implements CertificateEnrollmentOutboundPort {
  public sign(input: Parameters<CertificateEnrollmentOutboundPort['sign']>[0]): Promise<string> {
    const url = new URL(input.url);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new Error('CA URL must be HTTPS without credentials, a query, or a fragment.');
    }
    const body = JSON.stringify({ csr: input.csr });
    return new Promise((resolve, reject) => {
      const connection = request(
        new URL('/v1/certificates', url),
        {
          method: 'POST',
          ca: input.ca,
          signal: AbortSignal.timeout(15000),
          headers: {
            'content-type': 'application/json',
            'authorization': 'Bearer ' + input.credential,
            'content-length': Buffer.byteLength(body),
          },
        },
        (response) => {
          let contents = '';
          response.setEncoding('utf8');
          response.on('data', (data: string) => {
            contents += data;
            if (contents.length > 16000)
              connection.destroy(new Error('CA response exceeded the size limit.'));
          });
          response.on('error', reject);
          response.on('end', () => {
            if (response.statusCode !== 200) {
              reject(
                new Error('CA enrollment failed. Check the server credential and authorized names.')
              );
              return;
            }
            try {
              const parsed = z
                .object({ certificate: z.string().max(12000) })
                .parse(JSON.parse(contents));
              resolve(parsed.certificate);
            } catch {
              reject(new Error('CA returned an invalid certificate response.'));
            }
          });
        }
      );
      connection.on('error', reject);
      connection.end(body);
    });
  }
}
