const required = ['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_RELAY_URL'];
const optional = ['TEXT_RELAY_URL', 'MAIL_SUBSCRIBE_SITE_KEY'];
const bindings = [...required, 'MAIL_API_KEY', ...optional];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = () => { throw Error('Invalid sender response.'); };

function assignment(name, value) {
 if (typeof value !== 'string' || !value.trim() || /[\x00-\x1f\x7f\u2028\u2029]/u.test(value)) invalid();
 // readDeployEnvFile removes one surrounding pair of quotes. Preserve literal quotes from the response.
 const wrapped = value.length > 1 && /["']/.test(value[0]) && value.at(-1) === value[0];
 return name + '=' + (wrapped ? '"' + value + '"' : value);
}

export function senderEnvContents(original, data) {
 const settings = data?.settings, secret = data?.secret;
 if (!object(settings) || settings.MAIL_PROVIDER !== 'rer' || !object(secret) ||
  Object.keys(secret).length !== 1 || !Object.hasOwn(secret, 'MAIL_API_KEY')) invalid();
 if (Object.keys(settings).some(name => !required.includes(name) && !optional.includes(name))) invalid();
 const names = bindings.filter(name => !optional.includes(name) || Object.hasOwn(settings, name));
 const pending = new Map(names.map(name => [name, assignment(name, name === 'MAIL_API_KEY' ? secret[name] : settings[name])]));
 if (Object.values(settings).some(value => value.includes(secret.MAIL_API_KEY))) invalid();
 const eol = original.match(/\r?\n/)?.[0] ?? '\n';
 // Keep unrelated assignments and comments verbatim. A newly issued sender must not reuse a stale optional relay URL.
 let text = original.split(/(?<=\n)/).map(line => {
  const equals = line.indexOf('='), name = line.slice(0, equals);
  if (equals < 0 || !bindings.includes(name)) return line;
  if (!pending.has(name)) return '';
  const replacement = pending.get(name) + (line.match(/\r?\n$/)?.[0] ?? '');
  pending.delete(name);
  return replacement;
 }).join('');
 if (pending.size) {
  if (text && !text.endsWith('\n')) text += eol;
  text += [...pending.values()].join(eol) + eol;
 }
 return { text, names };
}
