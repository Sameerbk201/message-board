import { execFile } from 'node:child_process';
import { createHash, createPrivateKey, randomBytes, X509Certificate } from 'node:crypto';
import { chmod, link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { z } from 'zod';

import type { CertificateAuthorityOutboundPort } from '../../../app/ports/outbound/certificate-authority.outbound.port.js';

const openssl = promisify(execFile);
export async function runOpenSsl(args: readonly string[]): Promise<void> {
  try {
    await openssl('openssl', [...args], { timeout: 15000, maxBuffer: 1024 * 1024 });
  } catch {
    throw new Error('OpenSSL certificate operation failed. Check OpenSSL 3 and the issuer files.');
  }
}
export function localCertificateNames(): string[] {
  const names = new Set(['localhost', '127.0.0.1']);
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? [])
      if (address.family === 'IPv4' && !address.internal) names.add(address.address);
  }
  return [...names];
}

const credentialSchema = z.object({
  names: z.array(z.string()).min(1).max(20),
  expiresAt: z.number(),
});

/** Local private issuer. Its encrypted signing key and password stay in the issuer state directory. */
export class OpenSslCertificateAuthorityAdapter implements CertificateAuthorityOutboundPort {
  private readonly directory: string;

  public constructor(directory: string) {
    this.directory = directory;
  }

  public async initialize(): Promise<string> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const paths = ['ca.key', 'ca.crt', 'issuer-password'];
    const present = await Promise.all(
      paths.map(async (name) => {
        try {
          await readFile(join(this.directory, name));
          return true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
          throw error;
        }
      })
    );
    if (present.some(Boolean)) {
      if (!present.every(Boolean))
        throw new Error('Incomplete CA state; existing files were preserved.');
      const certificate = await this.certificate();
      const key = createPrivateKey({
        key: await readFile(join(this.directory, 'ca.key')),
        passphrase: (await readFile(join(this.directory, 'issuer-password'), 'utf8')).trim(),
      });
      if (!new X509Certificate(certificate).checkPrivateKey(key))
        throw new Error('CA key does not match its certificate.');
      return certificate;
    }
    const staging = await mkdtemp(join(this.directory, '.initialize-'));
    const published: string[] = [];
    try {
      await writeFile(join(staging, 'issuer-password'), randomBytes(32).toString('base64url'), {
        mode: 0o600,
      });
      await runOpenSsl([
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-sha256',
        '-days',
        '3650',
        '-subj',
        '/CN=Message Board Private CA',
        '-passout',
        'file:' + join(staging, 'issuer-password'),
        '-keyout',
        join(staging, 'ca.key'),
        '-out',
        join(staging, 'ca.crt'),
        '-addext',
        'basicConstraints=critical,CA:TRUE,pathlen:0',
        '-addext',
        'keyUsage=critical,keyCertSign,cRLSign',
      ]);
      await chmod(join(staging, 'ca.key'), 0o600);
      for (const name of paths) {
        const path = join(this.directory, name);
        await link(join(staging, name), path);
        published.push(path);
      }
      return await this.certificate();
    } catch (error) {
      for (const path of published) await rm(path);
      throw error;
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  public async certificate(): Promise<string> {
    const pem = await readFile(join(this.directory, 'ca.crt'), 'utf8');
    const ca = new X509Certificate(pem);
    if (!ca.ca || !ca.verify(ca.publicKey) || Date.parse(ca.validTo) <= Date.now())
      throw new Error('CA certificate is invalid or expired.');
    return pem;
  }

  public async createCredential(names: readonly string[]): Promise<string> {
    await this.certificate();
    const directory = join(this.directory, 'credentials');
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const credential = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(credential).digest('hex');
    await writeFile(
      join(directory, hash + '.json'),
      JSON.stringify({
        names,
        expiresAt: Date.now() + 365 * 24 * 60 * 60 * 1000,
      }),
      { mode: 0o600, flag: 'wx' }
    );
    return credential;
  }

  public async authorize(credential: string): Promise<readonly string[]> {
    const hash = createHash('sha256').update(credential).digest('hex');
    const path = join(this.directory, 'credentials', hash + '.json');
    try {
      const record = credentialSchema.parse(JSON.parse(await readFile(path, 'utf8')));
      if (record.expiresAt <= Date.now()) throw new Error('Expired enrollment credential.');
      return record.names;
    } catch {
      throw new Error('Enrollment credential was rejected.');
    }
  }

  public async sign(csr: string, names: readonly string[]): Promise<string> {
    await this.certificate();
    const staging = await mkdtemp(join(this.directory, '.sign-'));
    try {
      await writeFile(join(staging, 'request.csr'), csr, { mode: 0o600 });
      const extensions = [
        'basicConstraints=critical,CA:FALSE',
        'keyUsage=critical,digitalSignature,keyEncipherment',
        'extendedKeyUsage=serverAuth',
        'subjectAltName=' + names.map((name) => (isIP(name) ? 'IP:' : 'DNS:') + name).join(','),
      ].join('\n');
      await writeFile(join(staging, 'extensions'), extensions, { mode: 0o600 });
      await runOpenSsl(['req', '-in', join(staging, 'request.csr'), '-verify', '-noout']);
      // shortcut: This small private issuer signs directly with its root; use an offline root and intermediate before a production PKI rollout.
      await runOpenSsl([
        'x509',
        '-req',
        '-in',
        join(staging, 'request.csr'),
        '-CA',
        join(this.directory, 'ca.crt'),
        '-CAkey',
        join(this.directory, 'ca.key'),
        '-passin',
        'file:' + join(this.directory, 'issuer-password'),
        '-set_serial',
        '0x01' + randomBytes(15).toString('hex'),
        '-days',
        '30',
        '-sha256',
        '-subj',
        '/CN=' + (names[0] ?? 'Message Board'),
        '-extfile',
        join(staging, 'extensions'),
        '-out',
        join(staging, 'signed.crt'),
      ]);
      return await readFile(join(staging, 'signed.crt'), 'utf8');
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  public async serverTls(): Promise<{ key: Buffer; cert: Buffer }> {
    const directory = await mkdtemp(join(this.directory, '.https-'));
    try {
      await runOpenSsl([
        'req',
        '-new',
        '-newkey',
        'rsa:2048',
        '-noenc',
        '-subj',
        '/CN=localhost',
        '-keyout',
        join(directory, 'server.key'),
        '-out',
        join(directory, 'server.csr'),
      ]);
      const csr = await readFile(join(directory, 'server.csr'), 'utf8');
      const cert = await this.sign(csr, localCertificateNames());
      return { key: await readFile(join(directory, 'server.key')), cert: Buffer.from(cert) };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}
