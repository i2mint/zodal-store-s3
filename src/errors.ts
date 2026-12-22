/**
 * S3 error classification shared by the providers in this package.
 *
 * S3 signals a missing object as `NoSuchKey` (GetObject) or `NotFound`
 * (HeadObject), always with HTTP status 404. Anything else (access denied,
 * throttling, network) is a real failure and must propagate rather than be read
 * as "the item does not exist". So must a missing bucket, a 404 too.
 */
export function isMissingObject(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } } | null;
  if (e?.name === 'NoSuchBucket') return false;
  return (
    e?.name === 'NoSuchKey' ||
    e?.name === 'NotFound' ||
    e?.$metadata?.httpStatusCode === 404
  );
}

/**
 * "No item has this id", as `isNotFound` of `@zodal/store` 0.3.0 reads it: by its name. The
 * `NotFound` class itself is not in the 0.2 versions this package accepts, so it is not imported.
 */
export function notFound(id: string): Error & { id: string } {
  return Object.assign(new Error(`Item not found: ${id}`), { name: 'NotFound', id });
}
