import { checkWorkerIdentity, installerKeys } from './owner.mjs';
import { forgetPairing } from './owner-settings.mjs';
import { recordedOwner } from './owner-signin.mjs';

/** One `rer deploy --unpair`, under the record's lock (ownerSecret). An owner who came in only through the Business
 * would lose their way in with it, so nothing is written before the same reads `rer signin` makes show an owner it can
 * sign in. A Worker whose trust was partly or wholly deleted in Cloudflare is taken over as a deploy would. */
export function pairingEnd({origin, notice}) {
  let owner;
  const prove = async (api, state, live) => { owner ??= (await recordedOwner(api, state, live, origin)).email; };
  return {
    others: () => [],
    finishing: () => false,
    async adopt(api, worker, state) {
      const found = structuredClone(state), notes = [];
      const live = await checkWorkerIdentity(api, worker, found, async () => {}, {adoptSettings:true, unpair:true, notice:note => notes.push(note)});
      await prove(api, found, live);
      for (const key of Object.keys(state)) delete state[key];
      Object.assign(state, found);
      for (const note of notes) notice?.(note);
      return live;
    },
    async check(api, state, live) { await prove(api, state, live); return []; },
    /** The key and its public half on the Worker are the Business's (installer-key.mjs). */
    endsInstallerKey: (key, live) => Boolean(key) || live.version.resources.bindings.some(row => row.name === installerKeys && row.type === 'plain_text'),
    async finish(_api, state) { forgetPairing(state); return {owner}; },
  };
}
