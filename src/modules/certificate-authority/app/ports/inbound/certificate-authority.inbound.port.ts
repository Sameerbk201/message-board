export interface CertificateAuthorityInboundPort {
  initialize(): Promise<string>;
  certificate(): Promise<string>;
  createCredential(names: readonly string[]): Promise<string>;
  enroll(credential: string, csr: string): Promise<string>;
}
