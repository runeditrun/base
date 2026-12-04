import { assert } from './validation.mjs';

// Request strategies describe the wire parameters only. Every endpoint uses
// this reader to decide whether a reply actually has another page.
export async function* providerPages(envelope, path, {field, pagination = 'page', zone = false, signal} = {}) {
  assert(['page','cursor','r2-bounded','single'].includes(pagination), 'invalid-list-pagination');
  assert(pagination !== 'r2-bounded' || path === '/r2/buckets' && field === 'buckets', 'invalid-r2-bounded-list');
  const cursorMode = pagination === 'cursor' || pagination === 'r2-bounded';
  const url = new URL(path, 'https://api.cloudflare.com');
  const shape = providerListShape(path);
  const identity = shape?.identity;
  const seenRows = new Set();
  const perPage = Number(url.searchParams.get('per_page') ?? url.searchParams.get('limit') ?? (cursorMode ? 1000 : pagination === 'single' ? 10000 : 100));
  assert(Number.isSafeInteger(perPage) && perPage > 0, 'invalid-list-pagination');
  let cursor, total, count = 0, pageMode = false;
  let pages, numberedPageSize;
  const seenCursors = new Set();
  for (let page = 1; page <= 100; page++) {
    const query = new URLSearchParams(url.searchParams);
    if (cursor) {
      query.delete('page');
      if (pagination !== 'single' && !query.has('limit')) query.set('per_page',String(perPage));
      query.set('cursor',cursor);
    }
    else if ((pageMode || !cursorMode) && (pagination !== 'single' || page > 1)) query.set('page',String(page));
    if (pagination !== 'single' && !query.has('limit')) query.set('per_page',String(perPage));
    const requestPath = url.pathname + (query.size ? `?${query}` : '');
    let data, rows, next;
    try {
      data = await envelope(requestPath, {zone,signal});
      rows = field ? data.result?.[field] : data.result;
      assert(Array.isArray(rows), 'provider-invalid-list');
      assert(rows.length <= perPage, 'provider-partial-list');
      count += rows.length;
      const info = data.result_info;
      if (info == null) {
        // Durable Objects can omit the whole result_info on a full final cursor
        // page. Other full replies without metadata still need completion proof.
        const implicitEnd = cursor !== undefined && shape?.fullCursorEnd === true;
        assert(rows.length < (cursor ? perPage : numberedPageSize ?? perPage) || implicitEnd, 'provider-incomplete-pagination');
        assert(total === undefined || count === total, 'provider-partial-list');
      } else {
        assert(typeof info === 'object' && !Array.isArray(info), 'provider-incomplete-pagination');
        if (info.per_page !== undefined) {
          assert(Number.isSafeInteger(info.per_page) && info.per_page > 0 && info.per_page <= perPage, 'provider-incomplete-pagination');
          if (!cursor) {
            numberedPageSize ??= info.per_page;
            assert(info.per_page === numberedPageSize, 'provider-incomplete-pagination');
          }
        }
        const pageSize = info.per_page ?? (!cursor ? numberedPageSize : undefined) ?? perPage;
        assert(rows.length <= pageSize, 'provider-partial-list');
        if (info.count !== undefined) assert(info.count === rows.length, 'provider-partial-list');
        if (info.page !== undefined) assert(info.page === page, 'provider-incomplete-pagination');
        if (info.total_count !== undefined) {
          assert(Number.isSafeInteger(info.total_count) && info.total_count >= 0, 'provider-incomplete-pagination');
          total ??= info.total_count;
          assert(total === info.total_count, 'provider-pagination-changed');
        }
        if (info.total_pages !== undefined) {
          assert(Number.isSafeInteger(info.total_pages) && info.total_pages >= 0 && (info.total_pages > 0 || count === 0), 'provider-incomplete-pagination');
          pages ??= info.total_pages;
          assert(info.total_pages === pages && page <= Math.max(1, pages), 'provider-incomplete-pagination');
        }
        if (info.is_truncated !== undefined) assert(typeof info.is_truncated === 'boolean', 'provider-incomplete-pagination');
        assert(!info.delimited || Array.isArray(info.delimited) && !info.delimited.length, 'provider-incomplete-pagination');
        assert(info.cursor == null || typeof info.cursor === 'string', 'provider-invalid-cursor');
        const morePages = info.total_pages !== undefined && page < info.total_pages;
        const moreRows = total !== undefined && count < total;
        assert(total === undefined || count <= total, 'provider-partial-list');
        if (morePages && total !== undefined) assert(moreRows, 'provider-partial-list');
        assert(info.is_truncated !== false || !morePages && !moreRows, 'provider-incomplete-pagination');
        if (info.cursor) {
          assert(info.is_truncated !== false, 'provider-invalid-cursor');
          assert((info.total_pages === undefined || morePages) && (total === undefined || moreRows), 'provider-partial-list');
          assert(info.cursor.length <= 4096 && /^[a-zA-Z0-9_+\/=-]+$/.test(info.cursor) && !seenCursors.has(info.cursor), 'provider-invalid-cursor');
          seenCursors.add(info.cursor); next = info.cursor;
        } else if (info.is_truncated === true) {
          throw new Error('provider-incomplete-pagination');
        } else if (cursorMode && moreRows && !morePages) {
          throw new Error('provider-partial-list');
        } else if (morePages || moreRows) {
          assert(info.total_pages === undefined || morePages, 'provider-partial-list');
          next = true;
        } else {
          // Page-local counts on a full page say nothing about unread rows.
          if (rows.length === pageSize) {
            // An empty cursor ends the list even on page one. After following a
            // cursor, the provider can also end the list by omitting the next one.
            const cursorEnded = cursor !== undefined || Object.hasOwn(info, 'cursor');
            assert(total !== undefined || pages === page || info.is_truncated === false || cursorEnded, 'provider-incomplete-pagination');
          }
          assert(total === undefined || count === total, 'provider-partial-list');
        }
        if (next) assert(rows.length > 0 || morePages || typeof next === 'string', 'provider-partial-list');
      }
      // A cursor may be omitted at the end, but cannot override a declared page count.
      if (pages !== undefined) assert(Boolean(next) === (page < pages), 'provider-incomplete-pagination');
      if (identity) for (const row of rows) {
        const id = row?.[identity];
        assert(typeof id === 'string' && id.length, identity === 'uuid' ? 'invalid-d1-identity' : 'provider-invalid-list-identity');
        const caseInsensitive = ['id','uuid','consumer_id','queue_id'].includes(identity);
        if (caseInsensitive) assert(id.trim() === id, 'provider-invalid-list-identity');
        const key = caseInsensitive ? id.toLowerCase() : id;
        assert(!seenRows.has(key), 'provider-duplicate-list-identity');
        seenRows.add(key);
      }
    } catch (error) {
      // No response bodies, query values, account IDs or cursors in diagnostics.
      error.providerCall ??= {operation:`GET ${url.pathname}`,reason:error.message};
      throw error;
    }
    yield {rows,data};
    if (!next) return;
    cursor = typeof next === 'string' ? next : undefined;
    pageMode = next === true;
  }
  const error = new Error('provider-pagination-limit');
  error.providerCall = {operation:`GET ${url.pathname}`,reason:'Cloudflare continued advertising pages beyond the request limit'};
  throw error;
}

// A list's wire shape and stable row identity belong together. Mutable titles
// and other row metadata cannot turn one resource into two counted rows.
const accountLists = new Map([
  ['/d1/database', {identity:'uuid'}],
  ['/storage/kv/namespaces', {identity:'id'}],
  ['/queues', {identity:'queue_id'}],
  ['/r2/buckets', {field:'buckets', pagination:'cursor', identity:'name'}],
  ['/workers/scripts', {pagination:'single', identity:'id'}],
  ['/workers/durable_objects/namespaces', {identity:'id', fullCursorEnd:true}],
  ['/workers/domains', {identity:'id'}],
  ['/zones', {identity:'id'}],
  ['/containers/applications', {identity:'id'}],
  ['/challenges/widgets', {identity:'sitekey'}],
]);

export function providerListShape(path) {
  const base = path.split('?')[0];
  if (accountLists.has(base)) return accountLists.get(base);
  if (/^\/r2\/buckets\/[^/]+\/objects$/.test(base)) return {pagination:'cursor', identity:'key'};
  if (/^\/storage\/kv\/namespaces\/[^/]+\/keys$/.test(base)) return {pagination:'cursor', identity:'name'};
  if (/^\/queues\/[^/]+\/consumers$/.test(base)) return {pagination:'single', identity:'consumer_id'};
  if (/^\/zones\/[^/]+\/workers\/routes$/.test(base)) return {pagination:'single', identity:'id'};
  const collection = /^\/workers\/scripts\/[^/]+\/(versions|deployments|schedules|secrets)$/.exec(base)?.[1];
  if (collection === 'secrets') return {pagination:'single', identity:'name'};
  if (collection === 'schedules') return {field:'schedules', pagination:'single', identity:'cron'};
  if (collection) return {field:collection === 'versions' ? 'items' : 'deployments', identity:'id'};
}
