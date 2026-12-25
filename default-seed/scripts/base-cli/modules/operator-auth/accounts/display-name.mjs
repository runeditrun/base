// A signed-in operator corrects the name shown for them: at first-run setup
// (/setup) and later from the app's settings. It is not a credential, so no
// fresh proof is needed; the change is fenced to this session and operator version.
// Pages and mail name people by it, so an owner's name is not free for others.
import { deny } from '../errors.mjs';
import { requirePost } from '../http.mjs';
import { displayName } from './admin.mjs';

/** Names that read the same: letter case, spacing, width and invisible characters make no other name. */
const read = name => name.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\s+/gu, ' ').trim().toLowerCase();

export function displayNameChange({ config, store, clock, authenticate }) {
  return {
    async changeDisplayName(request, input) {
      requirePost(request, config);
      const actor = await authenticate(request);
      if (!actor) deny('unauthenticated', 401);
      const name = displayName(input?.displayName);
      if (name !== actor.operator.displayName) {
        if (actor.operator.role !== 'owner') {
          const owners = (await store.statement("SELECT display_name AS name FROM oa_operators WHERE role='owner' AND status<>'inactive'").all()).results;
          if (owners.some(owner => read(owner.name) === read(name))) deny('display_name_taken', 409);
        }
        const fence = store.actorFence(actor, clock());
        const [changed] = await store.batch([[`UPDATE oa_operators SET display_name=? WHERE id=? AND version=? AND ${fence.sql} RETURNING id`, [name, actor.operator.id, actor.operator.version, ...fence.args]]]);
        if (!changed.results.some(row => row.id === actor.operator.id)) deny('authority_changed', 409);
      }
      return store.operator(actor.operator.id);
    },
  };
}
