// This edition's identity: what its installed Lobby and its run site say.
// The deployment name and colour are the ones setup saves in src/branding.json; replace
// the purpose and tagline with the product's own when it has one.
import type { EditionIdentity } from './base/identity'
import branding from './branding.json'
import site from '../deploy-site.json'

export const identity: EditionIdentity = {
  // The seed's own name, credited in the Lobby footer; `deployment` is the name setup saves.
  product: 'Foundation',
  deployment: branding.name,
  purpose: '{deployment} runs on a technical foundation: owner sign-in, a D1 database and local development mail.',
  tagline: 'A technical foundation: owner sign-in, a D1 database and local development mail on one Cloudflare Worker.',
  signInPath: '/signin',
  // The run site `rer deploy --site` publishes (deploy-site.json).
  runSite: `https://${site.domain}`,
  // An installed instance serves the Lobby at /.
  installedHome: 'lobby',
  theme: '/rer-theme.css',
  mark: '/brand/mark.svg',
  logoUrl: branding.logoUrl ?? undefined,
  band: '/brand/band.svg',
  fonts: '/fonts/fonts.css',
  accentColor: branding.primaryColor,
  // The installation's customer-facing lines (lobby, signIn, mail), kept in src/branding.json.
  wording: branding.wording,
}
