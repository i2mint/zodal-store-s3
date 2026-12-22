/**
 * S3 error classification shared by the providers in this package.
 *
 * They read with GetObject, which says `NoSuchKey` when the object is not there. Any other failure
 * (access denied, throttling, network) is a real one and must propagate rather than be read as "the
 * item does not exist". So must every other 404: a missing bucket, a wrong endpoint, a proxy's page.
 */

import { DeleteObjectCommand } from '@aws-sdk/client-s3';

/** Did a read fail because the object is not there? */
export const isMissingObject = (err: unknown): boolean => (err as { name?: unknown } | null)?.name === 'NoSuchKey';

/** The part of an `S3Client` the providers use. */
interface Sender {
  send(command: any): Promise<any>;
}

/**
 * Run a call of the SDK, except for two failures that `@zodal/store` would take for "no item has this
 * id", which get another name and code (the SDK's error is the `cause`): a 404 without an S3 error code,
 * which the SDK names `NotFound`, and a credentials file that is not there (`ENOENT`).
 */
export async function callSdk<R>(call: () => Promise<R>): Promise<R> {
  try {
    return await call();
  } catch (err) {
    const { name, code, message } = (err ?? {}) as { name?: unknown; code?: unknown; message?: unknown };
    if (name === 'NotFound') throw new Error('S3 answered 404 without saying what is missing (a wrong endpoint, or a proxy?)', { cause: err });
    if (code === 'ENOENT') throw new Error(`The S3 client could not read a file it needs (credentials?): ${message}`, { cause: err });
    throw err;
  }
}

/** `client.send`, through `callSdk`. */
export const sendWith = (client: Sender) => (command: any): Promise<any> => callSdk(() => client.send(command));

/**
 * Delete each object. S3 deletes of a missing key succeed, so a failure is a real one. It does not keep
 * the others: the first is thrown once all were tried.
 */
export async function deleteAll(send: (command: any) => Promise<any>, bucket: string, keys: string[]): Promise<void> {
  const failures: unknown[] = [];
  for (const Key of keys) {
    try {
      await send(new DeleteObjectCommand({ Bucket: bucket, Key }));
    } catch (err) {
      if (!isMissingObject(err)) failures.push(err);
    }
  }
  if (failures.length > 0) throw failures[0];
}

/**
 * "No item has this id", as `isNotFound` of `@zodal/store` 0.3.0 reads it: by its name. The
 * `NotFound` class itself is not in the 0.2 versions this package accepts, so it is not imported.
 */
export function notFound(id: string): Error & { id: string } {
  return Object.assign(new Error(`Item not found: ${id}`), { name: 'NotFound', id });
}
