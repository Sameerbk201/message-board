export interface CertificateAuthorityOutboundPort {
  initialize(): Promise<string>;
  certificate(): Promise<string>;
  createCredential(names: readonly string[]): Promise<string>;
  authorize(credential: string): Promise<readonly string[]>;
  sign(csr: string, names: readonly string[]): Promise<string>;
  serverTls(): Promise<{ key: Buffer; cert: Buffer }>;
}
