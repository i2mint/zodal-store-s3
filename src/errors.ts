/**
 * S3 error classification shared by the providers in this package.
 *
 * They read with GetObject, which says `NoSuchKey` when the object is not there. Any other failure
 * (access denied, throttling, network) is a real one and must propagate rather than be read as "the
 * item does not exist". So must every other 404: a missing bucket, a wrong endpoint, a proxy's page.
 */
export const isMissingObject = (err: unknown): boolean => (err as { name?: unknown } | null)?.name === 'NoSuchKey';

/** The part of an `S3Client` the providers use. */
interface Sender {
  send(command: any): Promise<any>;
}

/**
 * `client.send`, except for two failures that `@zodal/store` would take for "no item has this id",
 * which get another name and code (the SDK's error is the `cause`): a 404 without an S3 error code,
 * which the SDK names `NotFound`, and a credentials file that is not there (`ENOENT`).
 */
export function sendWith(client: Sender): (command: any) => Promise<any> {
  return async (command) => {
    try {
      return await client.send(command);
    } catch (err) {
      const { name, code, message } = (err ?? {}) as { name?: unknown; code?: unknown; message?: unknown };
      if (name === 'NotFound') throw new Error('S3 answered 404 without saying what is missing (a wrong endpoint, or a proxy?)', { cause: err });
      if (code === 'ENOENT') throw new Error(`The S3 client could not read a file it needs (credentials?): ${message}`, { cause: err });
      throw err;
    }
  };
}

/**
 * "No item has this id", as `isNotFound` of `@zodal/store` 0.3.0 reads it: by its name. The
 * `NotFound` class itself is not in the 0.2 versions this package accepts, so it is not imported.
 */
export function notFound(id: string): Error & { id: string } {
  return Object.assign(new Error(`Item not found: ${id}`), { name: 'NotFound', id });
}
