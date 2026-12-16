import { importDoor } from './pairing-inputs.mjs';
import { receiptDoor, verifyImportDoor } from './import-door-receipt.mjs';
import { sameDeployment } from './owner.mjs';
import { secretNames } from './owner-secret-names.mjs';
import { bindingsFor, verifyWorkerBindings } from './render.mjs';
import { assert } from './validation.mjs';
import { verifyScheduledHandler } from './worker.mjs';

// Keep the kit's build and resolved secret names in memory. A later read of
// the checkout's record alone cannot vouch for a different serving version.
export function deploymentInspection(receipt, plan, {unsetSecrets, retiredSecrets, defaults}) {
  let provider = receipt.provider, doorReceipt = receipt;
  const resolved = [...bindingsFor(receipt.config,receipt.resources,plan), ...defaults];
  const publicRows = new Map(resolved.map(row => [row.name,row]));
  const retired = new Set(retiredSecrets);
  const expected = new Set(receipt.secrets.filter(name => !unsetSecrets.includes(name)));
  return {
    fingerprint:receipt.fingerprint,
    currentVersion:() => provider.versionId,
    confirmSecretChange(previous, next, changes, present) {
      if (!sameDeployment(previous, provider) || next.fingerprint !== receipt.fingerprint) return;
      provider = next.provider;
      // Only the named change can supersede the upload's expectations.
      // Unsetting a switch restores its public default, never its opaque value.
      for (const change of changes) {
        const {binding:name, plain, publicDefault} = change;
        if (name === importDoor) doorReceipt = next;
        if (present) retired.delete(name);
        else retired.add(name);
        if (present && !plain) expected.add(name);
        else expected.delete(name);
        publicRows.delete(name);
        const text = plain ? change.value : publicDefault;
        if (text !== undefined) publicRows.set(name,{type:'plain_text',name,text});
      }
    },
    verifyDeployment(live) {
      assert(sameDeployment(live,provider), 'owned-resource-replaced');
      verifyScheduledHandler(live,plan);
      const door = receiptDoor(doorReceipt, live);
      if (door !== undefined) verifyImportDoor(live, door);
      verifyWorkerBindings(live,[...publicRows.values()]);
    },
    verifySecrets(live, rows) {
      const names = secretNames(rows);
      assert(names, 'invalid-secret-list');
      assert(names.every(name => !retired.has(name)), 'binding-readback-mismatch');
      assert([...expected].every(name => names.includes(name)), 'missing-deployed-secret');
      // A missing optional secret is allowed, but the provider's three
      // descriptions of which opaque bindings exist must agree.
      for (const bindings of [live.settings.bindings, live.version.resources.bindings]) {
        assert(bindings.every(row => !retired.has(row.name) || publicRows.has(row.name)), 'binding-readback-mismatch');
        const visible = secretNames(bindings.filter(row => row.type === 'secret_text'));
        assert(visible && visible.length === names.length && visible.every(name => names.includes(name)), 'binding-readback-mismatch');
      }
    },
  };
}
