import { createPrivateKey, X509Certificate } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import type { Server } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ensureServerTls } from '../../../../application/infra/configs/server.tls.js';
import { startCertificateAuthorityServer } from '../../../adapters/inbound/https/https.certificate-authority.server.js';
import { HttpsCertificateEnrollmentAdapter } from '../../../adapters/outbound/https/https.certificate-enrollment.adapter.js';
import { runOpenSsl } from '../../../adapters/outbound/openssl/openssl.certificate-authority.adapter.js';
import { createCertificateAuthorityToolkit } from '../../../infra/di/certificate-authority.di.js';

describe('Private CA enrollment', () => {
  let directory: string;
  let issuer: ReturnType<typeof createCertificateAuthorityToolkit>;
  let server: Server | undefined;
  let url: string;
  let ca: Buffer;
  let csr: string;
  let token: string;
  const client = new HttpsCertificateEnrollmentAdapter();

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'message-board-ca-'));
    issuer = createCertificateAuthorityToolkit(join(directory, 'authority'));
    ca = Buffer.from(await issuer.service.initialize());
    await writeFile(join(directory, 'root.crt'), ca);
    token = await issuer.service.createCredential(['localhost', '127.0.0.1']);
    await writeFile(join(directory, 'server.token'), token, { mode: 0o600 });
    await runOpenSsl([
      'req',
      '-new',
      '-newkey',
      'rsa:2048',
      '-noenc',
      '-subj',
      '/CN=unapproved.example',
      '-addext',
      'subjectAltName=DNS:unapproved.example',
      '-keyout',
      join(directory, 'request.key'),
      '-out',
      join(directory, 'request.csr'),
    ]);
    csr = await readFile(join(directory, 'request.csr'), 'utf8');
    server = await startCertificateAuthorityServer({
      service: issuer.service,
      tls: await issuer.adapter.serverTls(),
      port: 0,
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a CA port.');
    url = 'https://127.0.0.1:' + String(address.port);
  });

  afterAll(async () => {
    const activeServer = server;
    if (activeServer)
      await new Promise<void>((resolve) => {
        activeServer.close(() => {
          resolve();
        });
      });
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it('creates an encrypted issuer key, exports only its public root, and reuses its identity', async () => {
    const publicRoot = new X509Certificate(ca);
    expect(publicRoot.ca).toBe(true);
    expect(publicRoot.verify(publicRoot.publicKey)).toBe(true);
    expect(new X509Certificate(await issuer.service.initialize()).fingerprint256).toBe(
      publicRoot.fingerprint256
    );
    const encrypted = await readFile(join(directory, 'authority', 'ca.key'), 'utf8');
    expect(encrypted.includes('BEGIN ENCRYPTED PRIVATE KEY')).toBe(true);
    const privateKey = createPrivateKey({
      key: encrypted,
      passphrase: (await readFile(join(directory, 'authority', 'issuer-password'), 'utf8')).trim(),
    });
    expect(publicRoot.checkPrivateKey(privateKey)).toBe(true);
  });

  it.skipIf(process.platform === 'win32')(
    'restricts signing keys, passwords, and enrollment records',
    async () => {
      const issuerPath = join(directory, 'authority');
      expect((await stat(issuerPath)).mode & 0o777).toBe(0o700);
      for (const name of ['ca.key', 'issuer-password']) {
        expect((await stat(join(issuerPath, name))).mode & 0o777).toBe(0o600);
      }
      const records = await readdir(join(issuerPath, 'credentials'));
      expect(records.length).toBeGreaterThan(0);
      expect((await stat(join(issuerPath, 'credentials', records[0] ?? ''))).mode & 0o777).toBe(
        0o600
      );
    }
  );

  it('issues a matching leaf certificate with only the names authorized for its credential', async () => {
    const signed = new X509Certificate(await client.sign({ url, ca, credential: token, csr }));
    expect(signed.ca).toBe(false);
    expect(signed.verify(new X509Certificate(ca).publicKey)).toBe(true);
    expect(
      signed.checkPrivateKey(createPrivateKey(await readFile(join(directory, 'request.key'))))
    ).toBe(true);
    expect(signed.checkHost('localhost')).toBe('localhost');
    expect(signed.checkIP('127.0.0.1')).toBe('127.0.0.1');
    expect(signed.checkHost('unapproved.example')).toBeUndefined();
  });

  it('rejects unauthorized enrollment', async () => {
    await expect(
      client.sign({ url, ca, credential: 'not-authorized'.repeat(4), csr })
    ).rejects.toThrow('enrollment failed');
  });

  it('rejects malformed CSRs even with a valid credential', async () => {
    await expect(
      client.sign({
        url,
        ca,
        credential: token,
        csr: '-----BEGIN CERTIFICATE REQUEST-----\ninvalid',
      })
    ).rejects.toThrow();
  });

  it.each([
    { names: [] },
    { names: ['../escape'] },
    { names: ['host/name'] },
    { names: ['bad\nname'] },
    { names: ['*'] },
  ])('rejects invalid credential scopes: %j', async ({ names }) => {
    await expect(issuer.service.createCredential(names)).rejects.toThrow();
  });

  it('enrolls a board once and reuses the valid certificate when the issuer is offline', async () => {
    const config = {
      url,
      caFile: join(directory, 'root.crt'),
      credentialFile: join(directory, 'server.token'),
      directory: join(directory, 'issued'),
    };
    const first = await ensureServerTls(config);
    expect(new X509Certificate(first.cert).verify(new X509Certificate(ca).publicKey)).toBe(true);
    const cached = await ensureServerTls({ ...config, url: 'https://127.0.0.1:1' });
    expect(cached.key.equals(first.key)).toBe(true);
    expect(cached.cert.equals(first.cert)).toBe(true);
  });

  it('preserves incomplete existing issuer files', async () => {
    const incomplete = join(directory, 'incomplete');
    await mkdir(incomplete);
    await writeFile(join(incomplete, 'ca.key'), 'existing material');
    await expect(
      createCertificateAuthorityToolkit(incomplete).service.initialize()
    ).rejects.toThrow('Incomplete');
    expect(await readFile(join(incomplete, 'ca.key'), 'utf8')).toBe('existing material');
  });
});
