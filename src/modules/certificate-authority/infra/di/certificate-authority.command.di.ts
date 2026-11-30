import { X509Certificate } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import type { CliCommand } from '../../../cli/domain/types/cli.command.types.js';
import type { PromptTerminalStreams } from '../../../prompt/domain/types/prompt.types.js';
import { startCertificateAuthorityServer } from '../../adapters/inbound/https/https.certificate-authority.server.js';

import { createCertificateAuthorityToolkit } from './certificate-authority.di.js';

interface AuthorityOptions {
  readonly stateDir?: string;
  readonly out?: string;
  readonly names?: string;
  readonly port?: string;
  readonly host?: string;
}
export function createCertificateAuthorityCommandToolkit(terminal: PromptTerminalStreams) {
  const state = (options: AuthorityOptions) =>
    createCertificateAuthorityToolkit(resolve(options.stateDir ?? 'tls/authority'));
  const common = [
    {
      flags: '--state-dir <directory>',
      description: 'Private issuer state directory (default: tls/authority)',
    },
  ];
  const commands: CliCommand<AuthorityOptions, Promise<void>>[] = [
    {
      command: 'ca-init',
      description: 'Initialize the private issuer and export its public CA certificate',
      options: [
        ...common,
        {
          flags: '--out <path>',
          description: 'Public certificate destination (default: message-board-ca.crt)',
        },
      ],
      action: async (options) => {
        const certificate = await state(options).service.initialize();
        const path = resolve(options.out ?? 'message-board-ca.crt');
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        try {
          await writeFile(path, certificate, { flag: 'wx', mode: 0o644 });
        } catch (error) {
          if (
            (error as NodeJS.ErrnoException).code !== 'EEXIST' ||
            (await readFile(path, 'utf8')) !== certificate
          )
            throw error;
        }
        terminal.output.write(
          'Public CA certificate: ' +
            path +
            '\nSHA-256: ' +
            new X509Certificate(certificate).fingerprint256 +
            '\n'
        );
      },
    },
    {
      command: 'ca-token',
      description: 'Create a server enrollment credential restricted to specific names',
      options: [
        ...common,
        {
          flags: '--names <dns-or-ip-list>',
          description: 'Comma-separated authorized DNS names and IPs',
        },
        { flags: '--out <path>', description: 'Private credential file to create (required)' },
      ],
      action: async (options) => {
        if (!options.names || !options.out) throw new Error('ca-token requires --names and --out.');
        const names = options.names.split(',').map((name) => name.trim());
        const token = await state(options).service.createCredential(names);
        const path = resolve(options.out);
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        await writeFile(path, token + '\n', { flag: 'wx', mode: 0o600 });
        terminal.output.write('Enrollment credential saved to ' + path + '\n');
      },
    },
    {
      command: 'ca-serve',
      description: 'Run the private HTTPS certificate issuer',
      options: [
        ...common,
        { flags: '-p, --port <port>', description: 'Issuer port (default: 8890)' },
        { flags: '--host <address>', description: 'Bind address (default: 127.0.0.1)' },
      ],
      action: async (options) => {
        const toolkit = state(options);
        await toolkit.service.certificate();
        const tls = await toolkit.adapter.serverTls();
        const server = await startCertificateAuthorityServer({
          service: toolkit.service,
          tls,
          port: Number(options.port ?? 8890),
          host: options.host ?? '127.0.0.1',
        });
        const address = server.address();
        terminal.output.write('Private CA listening: ' + JSON.stringify(address) + '\n');
        await new Promise<void>((done) => {
          const stop = (): void => {
            process.off('SIGINT', stop);
            process.off('SIGTERM', stop);
            server.close(() => {
              done();
            });
          };
          process.once('SIGINT', stop);
          process.once('SIGTERM', stop);
        });
      },
    },
  ];
  return { commands };
}
