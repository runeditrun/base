// On each scan the provider caps the request at one row. Neither the cursor
// used for page two nor its local count proves the second row is the last.
const namespacePath = '/workers/durable_objects/namespaces';
const queuePath = '/queues';
const first = '1'.repeat(32), second = '2'.repeat(32);

export const cursorCases = [namespacePath, queuePath].flatMap(path =>
 [false, true].map(finalOnly => ({
  label: (path === namespacePath ? 'namespace cursor without metadata' : 'queue cursor with only a row count')
   + (finalOnly ? ' at final readback' : ' during inventory'),
  path, finalOnly, cursorPages:true, reason:'provider-incomplete-pagination',
  prepare(_state, owned) {
   owned.queues['recorded-queue'] = {status:'created', id:'3'.repeat(32)};
  },
  page({read, params, complete}) {
   if (finalOnly && read === 1) return {result:[]};
   const continuation = params.has('cursor');
   const id = continuation ? second : first;
   const row = path === namespacePath ? {id, script:'foreign', class:'Independent'} : {queue_id:id, queue_name:'foreign-' + id};
   const info = continuation
    ? (complete ? {cursor:''} : path === namespacePath ? undefined : {count:1})
    : {cursor:'next', per_page:1};
   return {result:[row], result_info:info};
  },
 })));
