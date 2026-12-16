import { importDoor, importDoorValue } from './pairing-inputs.mjs';
import { assert, hash } from './validation.mjs';

// Plain values are public. For an opaque binding the provider can only attest its type.
export function readImportDoor(rows) {
  assert(Array.isArray(rows), 'invalid-provider-bindings');
  const bindings = rows.filter(row => row.name === importDoor);
  assert(bindings.length <= 1, 'binding-readback-mismatch');
  if (!bindings.length) return 'absent';
  const [row] = bindings;
  if (row.type === 'secret_text') return row.type;
  assert(row.type === 'plain_text', 'binding-readback-mismatch');
  return importDoorValue(row.text);
}

export function verifyImportDoor(worker, expected) {
  for (const rows of [worker.settings.bindings, worker.version.resources.bindings]) {
    assert(readImportDoor(rows) === expected, 'binding-readback-mismatch');
  }
}

export function receiptDoor(receipt, worker) {
  if (Object.hasOwn(receipt.config.vars, importDoor)) return importDoorValue(receipt.config.vars[importDoor]);
  if (receipt.importDoor !== undefined) {
    assert(['absent','secret_text'].includes(receipt.importDoor), 'invalid-import-door-receipt');
    return receipt.importDoor;
  }
  if (!receipt.secrets?.includes(importDoor)) return;
  // Legacy receipts listed the switch among declarations even for a plain default.
  // Pin the authenticated version's binding across both reads of both surfaces.
  const serving = readImportDoor(worker.version.resources.bindings);
  assert(serving !== 'absent', 'binding-readback-mismatch');
  return serving;
}

// A new receipt describes the resolved upload, including an optional switch
// that was declared but never bound. Leave the previous receipt untouched.
export function recordDeployedDoor(receipt, secrets) {
  delete receipt.importDoor;
  if (!Object.hasOwn(receipt.config.vars, importDoor) && (receipt.secrets.includes(importDoor) || secrets.names.includes(importDoor))) {
    receipt.importDoor = secrets.names.includes(importDoor) || secrets.bindings.some(row => row.name === importDoor) ? 'secret_text' : 'absent';
  }
}

export function recordChangedDoor(receipt, current, expected) {
  verifyImportDoor(current, expected);
  const names = new Set(receipt.secrets);
  if (expected === 'on' || expected === 'off') {
    receipt.config.vars[importDoor] = expected;
    delete receipt.importDoor;
  } else {
    delete receipt.config.vars[importDoor];
    receipt.importDoor = expected;
  }
  if (expected === 'secret_text') names.add(importDoor);
  else names.delete(importDoor);
  receipt.secrets = [...names];
  receipt.configSha256 = hash(receipt.config);
}
