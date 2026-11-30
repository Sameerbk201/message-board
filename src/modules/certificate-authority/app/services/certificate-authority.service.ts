import { isIP } from 'node:net';

import type { CertificateAuthorityInboundPort } from '../ports/inbound/certificate-authority.inbound.port.js';
import type { CertificateAuthorityOutboundPort } from '../ports/outbound/certificate-authority.outbound.port.js';

export function validateCertificateNames(names: readonly string[]): readonly string[] {
  const unique = [...new Set(names)];
  if (
    !unique.length ||
    unique.length > 20 ||
    unique.some((name) => {
      if (isIP(name)) return false;
      return (
        name.length > 253 ||
        !name.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(label))
      );
    })
  )
    throw new Error('Provide 1 through 20 valid DNS names or IP addresses.');
  return unique;
}

export class CertificateAuthorityService implements CertificateAuthorityInboundPort {
  private readonly deps: { readonly authority: CertificateAuthorityOutboundPort };

  public constructor(deps: { readonly authority: CertificateAuthorityOutboundPort }) {
    this.deps = deps;
  }
  public initialize(): Promise<string> {
    return this.deps.authority.initialize();
  }
  public certificate(): Promise<string> {
    return this.deps.authority.certificate();
  }
  public async createCredential(names: readonly string[]): Promise<string> {
    return await this.deps.authority.createCredential(validateCertificateNames(names));
  }
  public async enroll(credential: string, csr: string): Promise<string> {
    if (
      credential.length < 32 ||
      credential.length > 128 ||
      csr.length > 12000 ||
      !csr.startsWith('-----BEGIN CERTIFICATE REQUEST-----')
    )
      throw new Error('Invalid enrollment request.');
    const names = await this.deps.authority.authorize(credential);
    return this.deps.authority.sign(csr, validateCertificateNames(names));
  }
}
