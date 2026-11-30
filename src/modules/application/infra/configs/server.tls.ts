import { createPrivateKey, X509Certificate } from 'node:crypto';
import { chmod, link, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { join } from 'node:path';

import { PROJECT_ROOT } from '../../../../project.root.js';
import { HttpsCertificateEnrollmentAdapter } from '../../../certificate-authority/adapters/outbound/https/https.certificate-enrollment.adapter.js';
import {
  localCertificateNames,
  runOpenSsl,
} from '../../../certificate-authority/adapters/outbound/openssl/openssl.certificate-authority.adapter.js';
import { signSharedServerCertificate } from '../../../certificate-authority/adapters/outbound/x509/shared.certificate-authority.adapter.js';
import { loadClientCaCertificate } from '../../../certificate-authority/infra/configs/client.ca.certificate.js';

import { SELF_SIGNED_TLS_DIRECTORY } from './self-signed.tls.js';

export interface ServerCertificateEnrollmentOptions {
  readonly url: string;
  readonly credentialFile: string;
  readonly caFile?: string;
  readonly directory?: string;
}

function enrollmentFromEnv(): ServerCertificateEnrollmentOptions | undefined {
  const url = process.env.MESSAGE_BOARD_CA_URL;
  const credentialFile = process.env.MESSAGE_BOARD_CA_TOKEN_FILE;
  const caFile = process.env.MESSAGE_BOARD_CA_ROOT_PATH;
  if (!url && !credentialFile && !caFile) return undefined;
  if (!url || !credentialFile)
    throw new Error('CA mode requires MESSAGE_BOARD_CA_URL and MESSAGE_BOARD_CA_TOKEN_FILE.');
  return { url, credentialFile, ...(caFile ? { caFile } : {}) };
}

/** Use the deterministic development CA by default, or enroll with a configured private issuer. */
export async function ensureServerTls(
  config = enrollmentFromEnv()
): Promise<{ key: Buffer; cert: Buffer }> {
  const ca = await loadClientCaCertificate(
    config ? (config.caFile ?? join(PROJECT_ROOT, 'message-board-ca.crt')) : undefined
  );
  const root = new X509Certificate(ca);
  if (
    !root.ca ||
    !root.verify(root.publicKey) ||
    Date.parse(root.validFrom) > Date.now() ||
    Date.parse(root.validTo) <= Date.now()
  )
    throw new Error('The configured CA certificate is invalid or expired.');

  const names = config ? [] : localCertificateNames();
  const directory =
    config?.directory ?? join(SELF_SIGNED_TLS_DIRECTORY, config ? 'issued' : 'shared');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(join(directory, '.enroll-'));
  const keyPath = join(directory, 'server.key');
  const certPath = join(directory, 'server.crt');
  try {
    let key: Buffer;
    try {
      key = await readFile(keyPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      await runOpenSsl([
        'genpkey',
        '-algorithm',
        'RSA',
        '-pkeyopt',
        'rsa_keygen_bits:2048',
        '-out',
        join(staging, 'server.key'),
      ]);
      await chmod(join(staging, 'server.key'), 0o600);
      try {
        await link(join(staging, 'server.key'), keyPath);
      } catch (publishError) {
        if ((publishError as NodeJS.ErrnoException).code !== 'EEXIST') throw publishError;
      }
      key = await readFile(keyPath);
    }
    const privateKey = createPrivateKey(key);
    try {
      const cert = await readFile(certPath);
      const existing = new X509Certificate(cert);
      if (
        !existing.ca &&
        existing.checkPrivateKey(privateKey) &&
        existing.verify(root.publicKey) &&
        Date.parse(existing.validFrom) <= Date.now() &&
        Date.parse(existing.validTo) > Date.now() + 24 * 60 * 60 * 1000 &&
        names.every((name) => (isIP(name) ? existing.checkIP(name) : existing.checkHost(name)))
      ) {
        return { key, cert };
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    let pem: string;
    if (config) {
      const requestPath = join(staging, 'request.csr');
      await runOpenSsl([
        'req',
        '-new',
        '-key',
        keyPath,
        '-subj',
        '/CN=Message Board',
        '-out',
        requestPath,
      ]);
      const credential = (await readFile(config.credentialFile, 'utf8')).trim();
      pem = await new HttpsCertificateEnrollmentAdapter().sign({
        url: config.url,
        ca,
        credential,
        csr: await readFile(requestPath, 'utf8'),
      });
    } else {
      pem = await signSharedServerCertificate(privateKey, names);
    }
    const signed = new X509Certificate(pem);
    if (
      signed.ca ||
      !signed.checkPrivateKey(privateKey) ||
      !signed.verify(root.publicKey) ||
      Date.parse(signed.validTo) <= Date.now() ||
      Date.parse(signed.validFrom) > Date.now()
    ) {
      throw new Error('Issuer returned an invalid server certificate.');
    }
    await writeFile(join(staging, 'server.crt'), pem, { mode: 0o600 });
    await rename(join(staging, 'server.crt'), certPath);
    return { key, cert: Buffer.from(pem) };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
