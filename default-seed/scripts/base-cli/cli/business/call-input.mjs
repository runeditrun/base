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
// see even overwritten names. Only check numbers within the selected value
// (the arguments or tool result), leaving strings and RPC metadata alone.
export function jsonProblem(source, root, target, exactAmounts) {
 const stack = [];
 let numberChanged = false;
 const tokens = source.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]]|[^\s",:{}\[\]]+/g);
 for (const [token] of tokens) {
  if (token === '}' || token === ']') { stack.pop(); continue; }
  const parent = stack.at(-1);
  let start = token, value = root, key;
  if (parent?.keys) {
   key = JSON.parse(token);
   if (parent.keys.has(key)) return 'duplicate';
   parent.keys.add(key);
   start = tokens.next().value[0];
   value = parent.value != null && Object.hasOwn(parent.value, key) ? parent.value[key] : undefined;
  } else if (parent) {
   value = parent.value?.[parent.index++];
  }
  const selected = parent?.selected || value === target;
  if (start === '{') stack.push({ value, selected, keys: new Set() });
  if (start === '[') stack.push({ value, selected, index: 0 });
  if (selected && typeof value === 'number') {
   if (!sameNumber(start, value)) numberChanged = true;
   else if (key === 'amount' && Number.isSafeInteger(value) && value >= 0) exactAmounts?.add(parent.value);
  }
 }
 if (numberChanged) return 'number';
}

export function callProblem(source, root, { tool, need, args = root }) {
 const rules = tool === 'session.report' ? need?.policy_revision?.document?.rules : undefined;
 const exactAmounts = Array.isArray(rules) ? new WeakSet() : null;
 const problem = jsonProblem(source, root, args, exactAmounts);

 // Keep the more specific duplicate and policy diagnostics ahead of a general number error.
 if (problem === 'duplicate') return 'Duplicate JSON field. Use each JSON field name only once per object, including escaped spellings.';
 if (exactAmounts) for (const [index, rule] of rules.entries()) {
  for (const field of ['max', 'max_per_day']) {
   const limit = rule?.[field];
   if (limit && typeof limit === 'object' && !exactAmounts.has(limit)) {
    return `Use an exact integer from 0 to 9007199254740991 for need.policy_revision.document.rules[${index}].${field}.amount. Check the original value before submitting.`;
   }
  }
 }
 if (problem === 'number') return 'A JSON number would change in transit. Check its precision and range. Use a string for an ID if the tool accepts one.';
}
