import { describe, it, expect } from 'vitest';
import { createBifurcatedProvider, createInMemoryProvider } from '@zodal/store';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createS3BlobProvider, createS3ContentProvider } from '../src/index.js';
import { createPresignedRefGenerator } from '../src/presigned.js';
import { createFakeS3Client } from './fake-s3-client.js';

type Doc = { id: string; name?: string; body?: unknown; thumb?: unknown };

/** The fake client, with one kind of command failing on keys that end in `suffix` while `on` is true. */
function failingOn(commandName: string, suffix: string, errorName: string) {
  const inner = createFakeS3Client();
  const state = { on: true, sent: [] as string[] };
  const send = async (command: any) => {
    const name = command.constructor.name;
    state.sent.push(`${name} ${command.input.Key}`);
    if (state.on && name === commandName && command.input.Key.endsWith(suffix)) {
      throw Object.assign(new Error(errorName), { name: errorName, $metadata: { httpStatusCode: 503 } });
    }
    return inner.send(command);
  };
  return { client: { send } as unknown as S3Client, state };
}

const text = (bytes: unknown) => new TextDecoder().decode(bytes as Uint8Array);

/** Only "no such key" means "no content": any other failure let `ifAbsent` replace the content (zodal#211). */
describe('an object that cannot be read or deleted is not a missing one', () => {
  const blobs = (client: S3Client) => createS3BlobProvider<Doc>({ client, bucket: 'b', contentFields: ['body', 'thumb'] });

  it.each(['SlowDown', 'AccessDenied', 'NoSuchBucket'])('blob: %s is reported by getOne and by a bifurcated provider, and nothing is replaced', async (name) => {
    const { client, state } = failingOn('GetObjectCommand', '/body', name);
    const p = blobs(client);
    const both = createBifurcatedProvider<Doc>({
      metadataProvider: createInMemoryProvider([{ id: '1', name: 'a' }]) as any,
      contentProvider: p as any,
      contentFields: ['body', 'thumb'],
    });
    await p.create({ id: '1', body: 'precious' });
    await expect(p.getOne('1')).rejects.toMatchObject({ name });
    await expect(both.headContent!('1', 'body')).rejects.toMatchObject({ name });
    await expect(both.setContent!('1', 'body', 'new', { ifAbsent: true })).rejects.toMatchObject({ name });
    state.on = false;
    expect(text(await both.getContent!('1', 'body'))).toBe('precious');
    await both.setContent!('1', 'body', 'new', { ifAbsent: true });
    expect(text(await both.getContent!('1', 'body'))).toBe('precious');
    await both.setContent!('1', 'thumb', 'small', { ifAbsent: true }); // absent: written
    expect(text(await both.getContent!('1', 'thumb'))).toBe('small');
  });

  it('blob: getList says whether an id is held, and lists nothing', async () => {
    const p = blobs(createFakeS3Client());
    const held = async (id: string) => (await p.getList({ filter: { field: 'id', operator: 'eq', value: id } })).total;
    await p.create({ id: '1', thumb: 'small' });
    expect([await held('1'), await held('2')]).toEqual([1, 0]);
    expect((await p.getList({})).total).toBe(0);
    await expect(p.getList({ filter: { field: 'name', operator: 'eq', value: '1' } })).rejects.toThrow(/no filter but/);
    expect(Object.keys(await p.getOne('2'))).toEqual(['id']);
  });

  it('blob: content that cannot be read is not replaced when the bifurcated provider has another idField', async () => {
    const { client, state } = failingOn('GetObjectCommand', '/body', 'SlowDown');
    const both = createBifurcatedProvider<any>({
      metadataProvider: createInMemoryProvider([{ slug: 'a' }], { idField: 'slug' } as any) as any,
      contentProvider: blobs(client) as any,
      contentFields: ['body'],
      idField: 'slug',
    });
    await both.setContent!('a', 'body', 'precious');
    await expect(both.setContent!('a', 'body', 'new', { ifAbsent: true })).rejects.toMatchObject({ name: 'SlowDown' });
    state.on = false;
    expect(text(await both.getContent!('a', 'body'))).toBe('precious');
  });

  it('delete reports an object it cannot delete, after trying the others; the content provider keeps the item', async () => {
    const { client, state } = failingOn('DeleteObjectCommand', '/body', 'AccessDenied');
    const p = blobs(client);
    await p.create({ id: '1', body: 'text', thumb: 'small' });
    await expect(p.delete('1')).rejects.toMatchObject({ name: 'AccessDenied' });
    expect(Object.keys(await p.getOne('1'))).toEqual(['id', 'body']);

    const content = createS3ContentProvider<Doc>({ client, bucket: 'b', prefix: 'c/', contentFields: ['body'] });
    await content.create({ id: '1', name: 'a', body: 'text' });
    await expect(content.delete('1')).rejects.toMatchObject({ name: 'AccessDenied' });
    expect((await content.getOne('1')).name).toBe('a');
    state.on = false;
    await content.delete('1');
    await expect(content.getOne('1')).rejects.toMatchObject({ name: 'NotFound' });
    await expect(content.getContent!('1', 'body')).rejects.toMatchObject({ name: 'NoSuchKey' });
  });

  it('content: getList reports an item it cannot read, and passes over what is not JSON', async () => {
    const { client, state } = failingOn('GetObjectCommand', '1.json', 'SlowDown');
    const p = createS3ContentProvider<Doc>({ client, bucket: 'b', contentFields: ['body'] });
    state.on = false;
    await p.create({ id: '1', name: 'a' });
    await client.send(new PutObjectCommand({ Bucket: 'b', Key: 'notes.json', Body: 'not json' }));
    expect((await p.getList({})).total).toBe(1);
    state.on = true;
    await expect(p.getList({})).rejects.toMatchObject({ name: 'SlowDown' });
  });

  it('signing with a credentials file that is not there does not read as a missing item', async () => {
    const credentials = async () => { throw Object.assign(new Error('ENOENT: /no/token'), { code: 'ENOENT' }); };
    const sign = createPresignedRefGenerator({ client: new S3Client({ region: 'us-east-1', credentials }), bucket: 'b' });
    const error = await sign('1', 'body').then(() => undefined, (err) => err);
    expect([error.name, error.code, error.cause.code]).toEqual(['Error', undefined, 'ENOENT']);
  });
});
