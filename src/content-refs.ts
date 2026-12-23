/**
 * Content references in a write. A read gives a `ContentRef` where the content was, so an item that is
 * read, changed and written back carries references. Stored as it is, a reference would replace the very
 * content it stands for: the item's own is left out of the write ("unchanged"), any other is refused.
 *
 * The rule is `contentToWrite` of `@zodal/store` 0.3, which the 0.2 versions this package accepts lack.
 */

import { isContentRef, type ContentRef } from '@zodal/core';

const isSame = (a: ContentRef, b: { itemId: string; field: string }) => String(a.itemId) === String(b.itemId) && a.field === b.field;

/**
 * The content fields to store out of those given in a write to item `id` (none for a new item, which has
 * no content yet). Rejects for a reference that is not the item's own. Call it before anything is written.
 * `toContentRef` makes the references a read gives, which may name the item in another way.
 */
export async function contentToWrite(
  content: Record<string, unknown>,
  id?: string,
  toContentRef?: (itemId: string, field: string) => ContentRef | Promise<ContentRef>,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(content)) {
    if (!isContentRef(value)) out[field] = value;
    else if (
      id === undefined ||
      !(isSame(value, { itemId: id, field }) || (toContentRef && isSame(value, await toContentRef(id, field))))
    ) {
      throw new TypeError(`Field '${field}' was given a reference to the content of item ${value.itemId}, not content`);
    }
  }
  return out;
}
