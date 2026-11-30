// Changing these values changes the trust identity for this application.
export const sharedCaConfig = {
  seedLabel: 'shared-message-board:public-development-ca:v1',
  subject: 'CN=Message Board Shared Development CA v1',
  notBefore: '2020-01-01T00:00:00Z',
  notAfter: '2049-12-31T23:59:59Z',
} as const;
