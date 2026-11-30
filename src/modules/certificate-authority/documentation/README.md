# Private certificate authority module

[Documentation index](../../../../README.md) · [Issuer setup](../../../../documentation/cli/README.md#initialize-the-private-issuer)

`CertificateAuthorityService` implements the inbound enrollment port.
`OpenSslCertificateAuthorityAdapter` owns the private issuer files and signing operations.
`createCertificateAuthorityToolkit()` composes the adapter and service.

The issuer initializes a random RSA-2048 root valid for ten years.
Its encrypted private key and generated password stay in the private issuer directory.
Initialization reuses a complete existing identity and preserves incomplete files on failure.
No fixed password or private CA key is embedded in the client.

## Enrollment policy

An operator creates a random credential scoped to 1 through 20 DNS names or IP addresses.
The issuer stores its SHA-256 hash and scope, not the original credential.
Credentials expire after one year and can enroll or renew only certificates for their assigned names.
These are per-server enrollment credentials, not a shared application password.

The HTTPS adapter exposes `POST /v1/certificates` and a local `GET /health`.
Requests need a bearer credential and a signed CSR. JSON bodies are bounded to 16 KiB.
The issuer validates the CSR signature and sets the certificate SANs from the stored scope,
overriding any names or extensions requested by the CSR.
Issued leaf certificates are valid for 30 days, have `CA:FALSE`, and permit server authentication.

`HttpsCertificateEnrollmentAdapter` verifies the issuer's HTTPS certificate using the application root.
The application [TLS configuration](../../application/infra/configs/server.tls.ts) creates and preserves
the board's private key locally, validates the returned certificate, and atomically publishes it.
Valid cached certificates are reused offline; startup renews them when less than one day remains.
Renewal keeps the same private key and requires a valid enrollment credential.

The public `message-board-ca.crt` is embedded by the client build.
Ordinary clients do not enroll or need private certificates; mutual client-certificate authentication
is not part of this version.

## Operational limits

This is a single private issuer that signs directly with its protected root key.
It does not implement an offline-root/intermediate hierarchy or certificate revocation.
A production PKI rollout needs those lifecycle and operational controls.
Deleting an enrollment record blocks further issuance for that credential; already-issued certificates
remain valid until expiry.

Keep issuer state persistent and backed up. Replacing the root requires updating client trust.
Existing browsers need their own trust configuration. No system trust stores are modified by this app.

[Integration tests](../tests/vitests/integration/certificate-authority.integration.test.ts) use real
OpenSSL and HTTPS to verify encrypted key storage, file permissions, authorized SANs, rejected requests,
board enrollment, cached reuse, and preservation of incomplete state.
