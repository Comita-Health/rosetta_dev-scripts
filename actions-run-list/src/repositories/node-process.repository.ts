import { execFile } from 'node:child_process';
import { injectable } from 'inversify';
import type { IProcessResult } from '../types.js';

export interface IProcessRepository {
  execFile(file: string, args: string[]): Promise<IProcessResult>;
}

/**
 * Thin child_process adapter. AWS CLI stays behind ICloudFormationRepository;
 * this type never appears on Service exports.
 */
@injectable()
export class NodeProcessRepository implements IProcessRepository {
  execFile(file: string, args: string[]): Promise<IProcessResult> {
    return new Promise(resolve => {
      execFile(file, args, { timeout: 30_000 }, (err, stdout, stderr) => {
        const code =
          err === null || err === undefined
            ? 0
            : typeof err.code === 'number'
              ? err.code
              : 1;
        resolve({
          stdout: stdout === undefined ? '' : String(stdout),
          stderr: stderr === undefined ? '' : String(stderr),
          code
        });
      });
    });
  }
}
