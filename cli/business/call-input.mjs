// Compare the original decimal with the integer that JSON.stringify will send.
// Only pad to the number of digits supplied, never to the size of the exponent.
function exactAmount(token, value) {
 if (!token || !Number.isSafeInteger(value) || value < 0) return false;
 const [mantissa, exponent = '0'] = token.split(/[eE]/);
 const [whole, fraction = ''] = mantissa.split('.');
 const digits = (whole + fraction).replace(/^-?0*/, '');
 if (!digits) return value === 0;
 const integer = String(value);
 return value > 0 && digits.length + Number(exponent) - fraction.length === integer.length &&
  digits.padEnd(integer.length, '0') === integer.padEnd(digits.length, '0');
}

// JSON.parse has checked the grammar. Walk the same text in wire order so we
// see even overwritten names in a flag, arguments object or stdio request.
// Only session.report needs the original amount tokens for its policy rules.
export function callProblem(source, root, tool, need) {
 const rules = tool === 'session.report' ? need?.policy_revision?.document?.rules : undefined;
 const amounts = Array.isArray(rules) ? new WeakMap() : null, stack = [];
 const tokens = source.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]]|[^\s",:{}\[\]]+/g);
 for (const [token] of tokens) {
  if (token === '}' || token === ']') { stack.pop(); continue; }
  const parent = stack.at(-1);
  let start = token, value = root;
  if (parent?.keys) {
   const key = JSON.parse(token);
   if (parent.keys.has(key)) return 'Duplicate JSON field. Use each JSON field name only once per object, including escaped spellings.';
   parent.keys.add(key);
   start = tokens.next().value[0];
   value = parent.value != null && Object.hasOwn(parent.value, key) ? parent.value[key] : undefined;
   if (key === 'amount' && typeof value === 'number') amounts?.set(parent.value, start);
  } else if (parent) {
   value = parent.value?.[parent.index++];
  }
  if (start === '{') stack.push({ value, keys: new Set() });
  if (start === '[') stack.push({ value, index: 0 });
 }

 if (!amounts) return;
 for (const [index, rule] of rules.entries()) {
  for (const field of ['max', 'max_per_day']) {
   const limit = rule?.[field];
   if (limit && typeof limit === 'object' && !exactAmount(amounts.get(limit), limit.amount)) {
    return `Use an exact integer from 0 to 9007199254740991 for need.policy_revision.document.rules[${index}].${field}.amount. Check the original value before submitting.`;
   }
  }
 }
}
