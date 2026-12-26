// Compare decimal values, including when JSON.stringify switches to or from
// exponent notation. The decimal point moves without expanding the exponent.
function decimal(token) {
 const [mantissa, exponent = '0'] = token.split(/[eE]/);
 const [whole, fraction = ''] = mantissa.split('.');
 // Parsing preserves the sign of every nonzero number. Compare magnitudes.
 const digits = (whole + fraction).replace(/^-?0*/, '');
 return { digits, point: digits.length - fraction.length + Number(exponent) };
}

function sameNumber(token, value) {
 if (!Number.isFinite(value)) return false;
 const sent = JSON.stringify(value);
 if (token === sent) return true;
 const original = decimal(token);
 if (value === 0) return !original.digits;
 const wire = decimal(sent);
 return original.point === wire.point &&
  original.digits.padEnd(wire.digits.length, '0') === wire.digits.padEnd(original.digits.length, '0');
}

// JSON.parse has checked the grammar. Walk the same text in wire order so we
// see even overwritten names. Keep the envelope ID token separate from
// numbers in tool arguments and results, including their own id fields.
function inspectJson(source, root, target, envelope, exactAmounts) {
 const stack = [];
 let numberChanged = false, duplicate = false, idToken;
 const tokens = source.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]]|[^\s",:{}\[\]]+/g);
 for (const [token] of tokens) {
  if (token === '}' || token === ']') { stack.pop(); continue; }
  const parent = stack.at(-1);
  let start = token, value = root, key;
  if (parent?.keys) {
   key = JSON.parse(token);
   start = tokens.next().value[0];
   value = parent.value != null && Object.hasOwn(parent.value, key) ? parent.value[key] : undefined;
   const isId = envelope && parent.value === envelope && key === 'id';
   if (parent.keys.has(key)) {
    // A duplicate ID or data wrapper makes attribution impossible. Keep
    // looking after other duplicates in case an ambiguous ID comes later.
    if (isId || envelope && value === envelope) return { ambiguousId: true };
    duplicate = true;
   }
   parent.keys.add(key);
   if (isId) idToken = start;
  } else if (parent) {
   value = parent.value?.[parent.index++];
  }
  const selected = parent?.selected || value === target;
  if (start === '{') stack.push({ value, selected, keys: new Set() });
  if (start === '[') stack.push({ value, selected, index: 0 });
  if (!duplicate && selected && typeof value === 'number') {
   if (!sameNumber(start, value)) numberChanged = true;
   else if (key === 'amount' && Number.isSafeInteger(value) && value >= 0) exactAmounts?.add(parent.value);
  }
 }
 return { idToken, duplicate, numberChanged };
}

// checkedResponse compares the parsed ID. First make sure parsing did
// not round a different wire ID into a match, even on a refusal.
export function replyProblem(source, root, reply, receipt) {
 const { ambiguousId, idToken, duplicate, numberChanged } = inspectJson(source, root, receipt, reply);
 if (ambiguousId || typeof reply?.id === 'number' && !sameNumber(idToken, reply.id)) return 'id';
 // A duplicate can change discovery or turn a receipt into a refusal.
 // Only the number precision check depends on having a receipt.
 if (duplicate) return 'duplicate';
 if (receipt && numberChanged) return 'number';
}

export function inspectCall(source, root, { tool, need, args = root, envelope }) {
 const rules = tool === 'session.report' ? need?.policy_revision?.document?.rules : undefined;
 const exactAmounts = Array.isArray(rules) ? new WeakSet() : null;
 const scan = inspectJson(source, root, args, envelope, exactAmounts);
 return { idToken: scan.idToken, ambiguousId: scan.ambiguousId, problem: callProblem(scan, rules, exactAmounts) };
}

function callProblem({ duplicate, numberChanged }, rules, exactAmounts) {
 // Keep the more specific duplicate and policy diagnostics ahead of a general number error.
 if (duplicate) return 'Duplicate JSON field. Use each JSON field name only once per object, including escaped spellings.';
 if (exactAmounts) for (const [index, rule] of rules.entries()) {
  for (const field of ['max', 'max_per_day']) {
   const limit = rule?.[field];
   if (limit && typeof limit === 'object' && !exactAmounts.has(limit)) {
    return `Use an exact integer from 0 to 9007199254740991 for need.policy_revision.document.rules[${index}].${field}.amount. Check the original value before submitting.`;
   }
  }
 }
 if (numberChanged) return 'A JSON number would change in transit. Check its precision and range. Use a string for an ID if the tool accepts one.';
}
