export interface CertificateEnrollmentOutboundPort {
  sign(request: {
    readonly url: string;
    readonly ca: Buffer;
    readonly credential: string;
    readonly csr: string;
  }): Promise<string>;
}
