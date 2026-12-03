import { mailbox } from './parse.mjs';
import { invalid } from './errors.mjs';
import { shared } from './shared.mjs';

// The company an agent already knows (its website, the proposal), given once as
// the `company` object of `rer setup --answers FILE`. The shared keys reach every
// seed the same way: a setup field the seed declares for them (Base's Business-field
// table: APP_NAME, WORKSPACE_TIMEZONE, ...) and src/branding.json. The rest is first
// content a seed takes through its own first-run hook (src/first-run.json).
export const sharedKeys = ['name', 'timeZone', 'locale', 'currency', 'email', 'phone', 'address', 'website'];
const contactKeys = ['email', 'phone', 'address', 'website'];
const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const text = (value, key, limit) => {
 if (typeof value !== 'string' || !value.trim() || value.length > limit) throw invalid(`company.${key} is text of at most ${limit} characters.`);
 return value.trim();
};

function zone(value) {
 try { return new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone; }
 catch { throw invalid(`company.timeZone is not an IANA time zone such as America/Denver.`); }
}
function locale(value) {
 try { const [canonical] = Intl.getCanonicalLocales(value); if (canonical) return canonical; } catch { /* refused below */ }
 throw invalid(`company.locale is not a language tag such as en-US.`);
}
function currency(value) {
 const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
 try { if (/^[A-Z]{3}$/.test(code)) { new Intl.NumberFormat('en', { style: 'currency', currency: code }); return code; } } catch { /* refused below */ }
 throw invalid(`company.currency is not an ISO 4217 code such as USD.`);
}
// acme.example -> https://acme.example; undefined when it is not a web address.
export function webAddress(value) {
 const given = typeof value === 'string' ? value.trim() : '';
 if (!given || given.length > 300) return;
 try { const url = new URL(/^https?:\/\//i.test(given) ? given : `https://${given}`); if (url.hostname.includes('.')) return url.origin + (url.pathname === '/' ? '' : url.pathname); } catch { /* not an address */ }
}
function website(value) {
 const address = webAddress(text(value, 'website', 300));
 if (address) return address;
 throw invalid('company.website is the company\'s web address, such as https://example.com.');
}
// "09:00-17:00", ["08:00-12:00","13:00-17:00"] or "closed" per day key mon..sun.
function hours(value, key = 'hours') {
 if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid(`company.${key} is an object of days (mon..sun), each "09:00-17:00", a list of such ranges, or "closed".`);
 const result = {};
 for (const [day, ranges] of Object.entries(value)) {
  if (!days.includes(day)) throw invalid(`company.${key}.${day} is not a day; use ${days.join(', ')}.`);
  const list = ranges === 'closed' || ranges === null ? [] : Array.isArray(ranges) ? ranges : [ranges];
  result[day] = list.map(range => {
   const match = typeof range === 'string' && /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]|24):([0-5]\d)$/.exec(range.replace(/\s/g, ''));
   if (!match || match[1] + match[2] >= match[3] + match[4]) throw invalid(`company.${key}.${day} is not a range such as "09:00-17:00".`);
   return `${match[1]}:${match[2]}-${match[3]}:${match[4]}`;
  });
 }
 return result;
}
function list(value, key, item) {
 if (!Array.isArray(value) || value.length > 50) throw invalid(`company.${key} is a list of at most 50 entries.`);
 return value.map((entry, index) => {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw invalid(`company.${key}[${index}] is an object with a name.`);
  return item({ ...entry, name: text(entry.name, `${key}[${index}].name`, 160) }, `${key}[${index}]`);
 });
}
const offer = (entry, key) => {
 if (entry.minutes !== undefined && !(Number.isInteger(entry.minutes) && entry.minutes >= 5 && entry.minutes <= 1440)) throw invalid(`company.${key}.minutes is whole minutes from 5 to 1440.`);
 if (entry.price !== undefined && !(typeof entry.price === 'number' && entry.price >= 0)) throw invalid(`company.${key}.price is a number in the company's currency, such as 150 or 49.5.`);
 return entry;
};
const person = (entry, key) => {
 if (entry.email !== undefined && !mailbox(entry.email)) throw invalid(`company.${key}.email is a plain mailbox.`);
 return { ...entry, ...(entry.email ? { email: entry.email.toLowerCase() } : {}), ...(entry.hours !== undefined ? { hours: hours(entry.hours, `${key}.hours`) } : {}) };
};

// Checks the agent's company object; keeps first-content keys a seed may take.
export function readCompany(value, takes) {
 if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid('company is one JSON object: name, timeZone, locale, currency, email, phone, address, website, and what the company offers (offers, people, hours, about).');
 const company = {};
 for (const [key, given] of Object.entries(value)) {
  if (takes && !sharedKeys.includes(key) && !['about', 'offers', 'people', 'hours'].includes(key) && !Object.hasOwn(takes, key)) throw invalid(`Unknown answer field company.${key}.`);
  if (given === undefined || given === null || given === '') continue;
  if (key === 'name') company.name = text(given, key, 120);
  else if (key === 'timeZone') company.timeZone = zone(given);
  else if (key === 'locale') company.locale = locale(given);
  else if (key === 'currency') company.currency = currency(given);
  else if (key === 'email') { if (!mailbox(given)) throw invalid('company.email is the company\'s plain contact mailbox.'); company.email = given.toLowerCase(); }
  else if (key === 'phone') company.phone = text(given, key, 40);
  else if (key === 'address') company.address = text(given, key, 300);
  else if (key === 'website') company.website = website(given);
  else if (key === 'about') company.about = text(given, key, 500);
  else if (key === 'hours') company.hours = hours(given);
  else if (key === 'offers') company.offers = list(given, key, offer);
  else if (key === 'people') company.people = list(given, key, person);
  else if (/^[a-z][A-Za-z0-9]{0,39}$/.test(key)) company[key] = given;
  else throw invalid(`company.${key} is not a company key.`);
 }
 return company;
}

// en-US -> USD: the currency a locale's region uses, for the few regions a default needs.
const regionCurrency = { US: 'USD', GB: 'GBP', AU: 'AUD', NZ: 'NZD', CA: 'CAD', IE: 'EUR', DE: 'EUR', FR: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR', BE: 'EUR', AT: 'EUR', PT: 'EUR', FI: 'EUR', JP: 'JPY', IN: 'INR', SG: 'SGD', ZA: 'ZAR', CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK', MX: 'MXN', BR: 'BRL' };

// Lazily index Intl's canonical ISO 3166-1 regions and their IANA time zones so
// locale defaults follow the company's time zone or currency without a hand table.
let intlRegions;
function regionData() {
 if (intlRegions) return intlRegions;
 const zones = new Map(), regions = new Set();
 const names = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' });
 for (let first = 65; first <= 90; first++) {
  for (let second = 65; second <= 90; second++) {
   const code = String.fromCharCode(first, second);
   if (!names.of(code)) continue;
   let loc;
   try { loc = new Intl.Locale(`und-${code}`); } catch { continue; }
   if (loc.region !== code) continue;
   const list = typeof loc.getTimeZones === 'function' ? loc.getTimeZones() : loc.timeZones;
   if (!list?.length) continue;
   regions.add(code);
   for (const item of list) zones.set(item, code);
  }
 }
 return intlRegions = { zones, regions };
}
function regionFromTimeZone(value) {
 const given = typeof value === 'string' ? value.trim() : '';
 if (!given) return;
 const { zones } = regionData();
 const direct = zones.get(given);
 if (direct) return direct;
 try { return zones.get(new Intl.DateTimeFormat('en-US', { timeZone: given }).resolvedOptions().timeZone); }
 catch { /* not a known IANA zone */ }
}
function regionFromCurrency(value) {
 const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
 if (!/^[A-Z]{3}$/.test(code) || code.startsWith('X')) return;
 const region = code.slice(0, 2);
 return regionData().regions.has(region) ? region : undefined;
}
function localeForRegion(region) {
 if (!region) return;
 try {
  const { language, region: canonical } = new Intl.Locale(`und-${region}`).maximize();
  if (language && language !== 'und' && canonical) return `${language}-${canonical}`;
 } catch { /* fall back below */ }
}
function defaultLocale(company) {
 const fromZone = localeForRegion(regionFromTimeZone(company.timeZone));
 if (fromZone) return { locale: fromZone, reason: `locale ${fromZone} (from time zone ${company.timeZone.trim()})` };
 const fromCurrency = localeForRegion(regionFromCurrency(company.currency));
 if (fromCurrency) return { locale: fromCurrency, reason: `locale ${fromCurrency} (from currency ${company.currency.trim().toUpperCase()})` };
 return { locale: 'en-US', reason: 'locale en-US' };
}

// Fills the shared keys that were not given with a stated default. Each
// assumption is one short phrase the agent reports to the owner.
export function withDefaults(company) {
 const filled = { ...company }, assumed = [];
 if (!filled.timeZone) { filled.timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; assumed.push(`time zone ${filled.timeZone} (this computer's)`); }
 if (!filled.locale) {
  const derived = defaultLocale(company);
  filled.locale = derived.locale;
  assumed.push(derived.reason);
 }
 if (!filled.currency) {
  const region = new Intl.Locale(filled.locale).maximize().region;
  filled.currency = regionCurrency[region] ?? 'USD';
  assumed.push(`currency ${filled.currency} (from locale ${filled.locale})`);
 }
 return { company: filled, assumed };
}

// The setup fields a seed declares for a shared key, by Base's Business-field
// table, filled from what the company gave (not from an assumed default) unless
// the answers file names the field itself.
const fieldsFor = { name: 'display_name', timeZone: 'timezone', currency: 'currency' };
export async function companyFieldAnswers(company, fields, given) {
 const { BUSINESS_FIELD_INPUTS } = await shared('schema/business-field-inputs.mjs');
 const answers = {}, applied = [];
 for (const [key, businessField] of Object.entries(fieldsFor)) {
  for (const field of fields) {
   if (field.kind === 'secret' || /TAGLINE/.test(field.name) || !BUSINESS_FIELD_INPUTS[businessField].includes(field.name.toUpperCase())) continue;
   if (field.businessField !== undefined && field.businessField !== businessField) continue;
   if (company[key] === undefined || Object.hasOwn(given, field.name)) continue;
   answers[field.name] = company[key];
   applied.push(`${key} ${JSON.stringify(company[key])} (${field.name})`);
  }
 }
 // A field declaring "prefill": "company-website" (Uptime's site to watch) takes the website.
 for (const field of fields) {
  if (field.prefill !== 'company-website' || company.website === undefined || Object.hasOwn(given, field.name)) continue;
  answers[field.name] = company.website;
  applied.push(`website ${JSON.stringify(company.website)} (${field.name})`);
 }
 return { answers, applied };
}

export const contact = company => Object.fromEntries(contactKeys.filter(key => company[key] !== undefined).map(key => [key, company[key]]));
