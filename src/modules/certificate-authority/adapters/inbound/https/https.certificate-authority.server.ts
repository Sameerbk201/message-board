import { createServer } from 'node:https';
import type { Server } from 'node:https';

import express from 'express';
import { z } from 'zod';

import type { CertificateAuthorityInboundPort } from '../../../app/ports/inbound/certificate-authority.inbound.port.js';

const enrollmentSchema = z.object({ csr: z.string().max(12000) });

export async function startCertificateAuthorityServer(deps: {
  readonly service: CertificateAuthorityInboundPort;
  readonly tls: { key: Buffer; cert: Buffer };
  readonly port: number;
  readonly host?: string;
}): Promise<Server> {
  if (!Number.isInteger(deps.port) || deps.port < 0 || deps.port > 65535)
    throw new Error('Invalid CA port.');
  const app = express();
  app.disable('x-powered-by');
  app.get('/health', (_request, response) => {
    response.json({ status: 'ok' });
  });
  app.post(
    '/v1/certificates',
    express.json({ limit: '16kb', strict: true }),
    async (request, response) => {
      const authorization = request.get('authorization');
      const packet = enrollmentSchema.safeParse(request.body);
      if (!authorization?.startsWith('Bearer ') || !packet.success) {
        response.status(400).json({ error: 'Invalid certificate request.' });
        return;
      }
      try {
        const certificate = await deps.service.enroll(authorization.slice(7), packet.data.csr);
        response.json({ certificate });
      } catch {
        response.status(403).json({ error: 'Certificate enrollment was rejected.' });
      }
    }
  );
  app.use((_request, response) => {
    response.status(404).type('text').send('404 not found');
  });
  app.use(
    (
      _error: unknown,
      _request: express.Request,
      response: express.Response,
      _next: express.NextFunction
    ) => {
      response.status(400).json({ error: 'Invalid certificate request.' });
    }
  );
  const server = createServer(deps.tls, app);
  server.requestTimeout = 15000;
  await new Promise<void>((resolve, reject) => {
    const fail = (error: Error): void => {
      reject(error);
    };
    server.once('error', fail);
    server.listen(deps.port, deps.host ?? '127.0.0.1', () => {
      server.off('error', fail);
      resolve();
    });
  });
  return server;
}
