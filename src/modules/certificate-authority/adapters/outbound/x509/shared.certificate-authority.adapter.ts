import 'reflect-metadata';

import { createHash, createPrivateKey, createPublicKey, randomBytes } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { isIP } from 'node:net';

import {
  AuthorityKeyIdentifierExtension,
  BasicConstraintsExtension,
  ExtendedKeyUsage,
  ExtendedKeyUsageExtension,
  KeyUsageFlags,
  KeyUsagesExtension,
  PemConverter,
  SubjectAlternativeNameExtension,
  SubjectKeyIdentifierExtension,
  X509CertificateGenerator,
} from '@peculiar/x509';

import { sharedCaConfig } from '../../../infra/configs/shared.ca.config.js';

const algorithm = { name: 'Ed25519' };

async function generateAuthority() {
  // shortcut: This public development CA provides shared TLS compatibility; use the private issuer for authentication.
  const seed = createHash('sha256').update(sharedCaConfig.seedLabel).digest();
  // PKCS#8 prefix for an Ed25519 private key containing a 32-byte seed (RFC 8410).
  const privateDer = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]);
  const privateKey = createPrivateKey({ key: privateDer, format: 'der', type: 'pkcs8' });
  const publicDer = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  const keys = {
    privateKey: await crypto.subtle.importKey('pkcs8', privateDer, algorithm, false, ['sign']),
    publicKey: await crypto.subtle.importKey('spki', publicDer, algorithm, true, ['verify']),
  };
  const certificate = await X509CertificateGenerator.createSelfSigned({
    name: sharedCaConfig.subject,
    serialNumber: '01',
    notBefore: new Date(sharedCaConfig.notBefore),
    notAfter: new Date(sharedCaConfig.notAfter),
    signingAlgorithm: algorithm,
    keys,
    extensions: [
      new BasicConstraintsExtension(true, 0, true),
      new KeyUsagesExtension(KeyUsageFlags.keyCertSign, true),
      await SubjectKeyIdentifierExtension.create(keys.publicKey),
    ],
  });
  return { certificate, signingKey: keys.privateKey };
}

let authority: ReturnType<typeof generateAuthority> | undefined;

export async function generateSharedCaCertificate(): Promise<Buffer> {
  const { certificate } = await (authority ??= generateAuthority());
  return Buffer.from(PemConverter.encode(certificate.rawData, 'CERTIFICATE'));
}

export async function signSharedServerCertificate(
  serverPrivateKey: KeyObject,
  names: readonly string[]
): Promise<string> {
  const { certificate, signingKey } = await (authority ??= generateAuthority());
  const publicKey = createPublicKey(serverPrivateKey).export({ format: 'der', type: 'spki' });
  const now = Date.now();
  const leaf = await X509CertificateGenerator.create({
    serialNumber: '01' + randomBytes(15).toString('hex'),
    subject: 'CN=Message Board',
    issuer: certificate.subject,
    notBefore: new Date(now - 60_000),
    notAfter: new Date(Math.min(now + 30 * 24 * 60 * 60 * 1000, certificate.notAfter.getTime())),
    publicKey,
    signingKey,
    signingAlgorithm: algorithm,
    extensions: [
      new BasicConstraintsExtension(false, undefined, true),
      new KeyUsagesExtension(KeyUsageFlags.digitalSignature, true),
      new ExtendedKeyUsageExtension([ExtendedKeyUsage.serverAuth]),
      new SubjectAlternativeNameExtension(
        names.map((name) => ({ type: isIP(name) ? 'ip' : 'dns', value: name }))
      ),
      await AuthorityKeyIdentifierExtension.create(certificate),
    ],
  });
  return PemConverter.encode(leaf.rawData, 'CERTIFICATE');
}
