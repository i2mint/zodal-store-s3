/**
 * An item that is read and written back keeps its content. `getOne` gives a content field as a
 * `ContentRef`: the item's own reference in a write means "unchanged", any other is refused, and
 * nothing is written then. Also the content contract of `@zodal/store/testing`.
 */

import { describe, expect, it } from 'vitest';
import { contentContract, type ContractRow } from '@zodal/store/testing';
import { createS3BlobProvider, createS3ContentProvider } from '../src/index.js';
import { createFakeS3Client } from './fake-s3-client.js';

const ref = (itemId: string, field = 'body') => ({ _tag: 'ContentRef' as const, field, itemId });
const text = async (p: any, id: string, field = 'body') => new TextDecoder().decode(await p.getContent(id, field));

const makeContent = async (options: Record<string, unknown> = {}) => {
  const p = createS3ContentProvider<any>({ client: createFakeS3Client(), bucket: 'b', contentFields: ['body', 'cover'], ...options });
  await p.create({ id: 'a', title: 'A', body: 'body of a', cover: 'cover of a' });
  await p.create({ id: 'b', title: 'B', body: 'body of b' });
  return p;
};

describe('content provider: a reference in a write', () => {
  it.each([
    ['plain references', {}],
    ['eager reads', { detailStrategy: 'eager' }],
    ['references with a signed url', { toContentRef: async (id: string, field: string) => ({ ...ref(id, field), url: `https://x/${id}?sig=${Math.random()}` }) }],
    ['references that name the item their own way', { toContentRef: (id: string, field: string) => ref(`docs/${id}`, field) }],
  ])('an item read, changed and written back keeps its content (%s)', async (_, options) => {
    const p = await makeContent(options);
    await p.update('a', { ...(await p.getOne('a')), title: 'Changed' });
    expect((await p.getOne('a')).title).toBe('Changed');
    expect(await text(p, 'a')).toBe('body of a');
    expect(await text(p, 'a', 'cover')).toBe('cover of a');
  });

  it('new content beside an own reference is written', async () => {
    const p = await makeContent();
    await p.update('a', { ...(await p.getOne('a')), body: 'new body' });
    expect(await text(p, 'a')).toBe('new body');
    expect(await text(p, 'a', 'cover')).toBe('cover of a');
  });

  it.each([
    ['another item', ref('b')],
    ['another field', ref('a', 'cover')],
  ])('update refuses a reference to the content of %s, and writes nothing', async (_, foreign) => {
    const p = await makeContent();
    await expect(p.update('a', { title: 'Changed', cover: 'new', body: foreign })).rejects.toThrow(/reference/);
    expect((await p.getOne('a')).title).toBe('A');
    expect(await text(p, 'a')).toBe('body of a');
    expect(await text(p, 'a', 'cover')).toBe('cover of a');
  });

  it('updateMany refuses a reference that belongs to one of the items, before any is written', async () => {
    const p = await makeContent();
    await expect(p.updateMany(['a', 'b'], { title: 'Changed', body: ref('a') })).rejects.toThrow(/reference/);
    expect((await p.getList({})).data.map((x: any) => x.title).sort()).toEqual(['A', 'B']);
    expect(await text(p, 'b')).toBe('body of b');
  });

  it('updateMany skips an id with no item, also beside a reference', async () => {
    const p = await makeContent();
    await p.updateMany(['a', 'gone'], { title: 'Changed', body: ref('a') });
    expect((await p.getOne('a')).title).toBe('Changed');
    expect(await text(p, 'a')).toBe('body of a');
  });

  it('create refuses a reference, its own id included, and leaves no item', async () => {
    const p = await makeContent();
    for (const itemId of ['a', 'c']) await expect(p.create({ id: 'c', title: 'C', body: ref(itemId) })).rejects.toThrow(/reference/);
    await expect(p.getOne('c')).rejects.toMatchObject({ name: 'NotFound' });
  });

  it('setContent takes an own reference as "unchanged" and refuses another', async () => {
    const p = await makeContent();
    expect(await p.setContent!('a', 'body', ref('a'))).toEqual(ref('a'));
    expect(await text(p, 'a')).toBe('body of a');
    await expect(p.setContent!('a', 'body', ref('b'))).rejects.toThrow(/reference/);
    expect(await text(p, 'a')).toBe('body of a');
  });
});

describe('blob provider: a reference in a write', () => {
  it('leaves the content as it is for its own, and refuses any other', async () => {
    const p = createS3BlobProvider<any>({ client: createFakeS3Client(), bucket: 'b', contentFields: ['body', 'cover'] });
    await p.create({ id: 'a', body: 'body of a' });
    await p.create({ id: 'b', body: 'body of b' });

    await p.update('a', { body: ref('a') });
    await p.setContent!('a', 'body', ref('a'));
    expect(await text(p, 'a')).toBe('body of a');

    await expect(p.update('a', { cover: 'new', body: ref('b') })).rejects.toThrow(/reference/);
    await expect(p.updateMany(['a', 'b'], { body: ref('a') })).rejects.toThrow(/reference/);
    await expect(p.setContent!('a', 'body', ref('b'))).rejects.toThrow(/reference/);
    await expect(p.create({ id: 'c', cover: 'new', body: ref('c') })).rejects.toThrow(/reference/);
    expect(await text(p, 'a')).toBe('body of a');
    expect(await text(p, 'b')).toBe('body of b');
    expect(await p.getOne('c')).toEqual({ id: 'c' });
    expect(Object.keys(await p.getOne('a')).sort()).toEqual(['body', 'id']);
  });
});

const shapes = {
  'content provider': async (seed: ContractRow[]) => {
    const p = createS3ContentProvider<ContractRow>({ client: createFakeS3Client(), bucket: 'b', contentFields: ['body'] });
    for (const row of seed) await p.create(row);
    return p;
  },
  'blob provider': () => createS3BlobProvider<ContractRow>({ client: createFakeS3Client(), bucket: 'b', contentFields: ['body'] }),
};
for (const [label, make] of Object.entries(shapes)) {
  const cases = await contentContract({ make });
  describe(`${label}: content contract`, () => {
    for (const c of cases) (c.skip ? it.skip : it)(c.name, c.run);
  });
}
