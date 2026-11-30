import { OpenSslCertificateAuthorityAdapter } from '../../adapters/outbound/openssl/openssl.certificate-authority.adapter.js';
import { CertificateAuthorityService } from '../../app/services/certificate-authority.service.js';

export function createCertificateAuthorityToolkit(directory: string) {
  const adapter = new OpenSslCertificateAuthorityAdapter(directory);
  return { adapter, service: new CertificateAuthorityService({ authority: adapter }) };
}
