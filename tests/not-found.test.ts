import { describe, it, expect } from 'vitest';
import { createS3BlobProvider, createS3ContentProvider, createS3Provider } from '../src/index.js';

type Row = { id: string; name: string; body?: string };

const failing = (name: string, httpStatusCode: number) =>
  ({ send: async () => { throw Object.assign(new Error(name), { name, $metadata: { httpStatusCode } }); } }) as any;

/** `isNotFound` of @zodal/store 0.3.0 knows the error by its name (zodal#183). */
describe('a missing object rejects with NotFound, a missing bucket does not', () => {
  const providers = {
    items: (client: any) => createS3Provider<Row>({ client, bucket: 'b' }),
    content: (client: any) => createS3ContentProvider<Row>({ client, bucket: 'b', contentFields: ['body'] }),
  };

  it.each(Object.entries(providers))('%s', async (_name, make) => {
    const calls = (p: ReturnType<typeof make>) => [() => p.getOne('x'), () => p.update('x', { name: 'b' }), () => p.update('x', {}), () => p.delete('x')];
    for (const call of calls(make(failing('NoSuchKey', 404)))) {
      await expect(call()).rejects.toMatchObject({ name: 'NotFound', id: 'x', message: 'Item not found: x' });
    }
    for (const [name, status] of [['NoSuchBucket', 404], ['NoSuchAccessPoint', 404], ['AccessDenied', 403]] as const) {
      const p = make(failing(name, status));
      for (const call of calls(p)) await expect(call()).rejects.toMatchObject({ name });
      await expect(p.updateMany(['x'], { name: 'b' })).rejects.toMatchObject({ name });
      await expect(p.create({ id: 'x', name: 'a' })).rejects.toMatchObject({ name });
    }
    // The SDK's name for a 404 without an S3 code (a proxy's page): nobody may take it for a missing item.
    const p = make(failing('NotFound', 404));
    for (const call of [...calls(p), () => p.updateMany(['x'], { name: 'b' }), () => p.create({ id: 'x', name: 'a' }), () => p.getList({})]) {
      await expect(call()).rejects.toMatchObject({ name: 'Error', cause: { name: 'NotFound' } });
    }
  });

  it('a credentials file that is not there is no missing item, nor is an unnamed 404 of a blob', async () => {
    const client = { send: async () => { throw Object.assign(new Error('ENOENT: /no/token'), { code: 'ENOENT' }); } } as any;
    const error = await providers.items(client).getOne('x').then(() => undefined, (e) => e);
    expect([error.name, error.code, error.cause.code]).toEqual(['Error', undefined, 'ENOENT']);
    const blobs = createS3BlobProvider<Row>({ client: failing('NotFound', 404), bucket: 'b', contentFields: ['body'] });
    for (const call of [() => blobs.getContent!('x', 'body'), () => blobs.setContent!('x', 'body', 'text')]) {
      await expect(call()).rejects.toMatchObject({ name: 'Error', cause: { name: 'NotFound' } });
    }
  });
});
