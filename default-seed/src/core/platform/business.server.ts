import { createBusinessSettings } from '../../../../modules/business-settings/index'
import { createOperatorAuth } from '../../../../modules/operator-auth/index.mjs'
import type { BusinessManifest } from '../../../../modules/business-settings/types'
import type { Bindings } from './bindings.server'
import { authConfig } from './auth/config.server'
import { operatorMail, operatorMailHooks } from './auth/mail.server.mjs'
import { workspaceStyles } from './business-styles.server'

export const businessManifest: BusinessManifest = {
  settings: 1,
  values: ['display_name', 'owner_name', 'brand_color', 'logo', 'timezone'],
  team: { roles: { admin: 'admin', member: 'member' } },
}

export function businessSettings(bindings: Bindings) {
  const auth = createOperatorAuth({ db: bindings.DB, config: authConfig(bindings), mailSender: operatorMail(bindings), hooks: operatorMailHooks(bindings),
    // This auth is what the settings are built with, so it reads their company name only when it writes a mail.
    companyName: async (): Promise<string | undefined> => (await settings.publicBrand()).displayName, clientIp: request => request.headers.get('CF-Connecting-IP') ?? '' })
  const settings = createBusinessSettings({ db: bindings.DB, trust: bindings.RER_BUSINESS_TRUST, business: businessManifest, team: auth.businessTeam })
  return { ...settings, async handle(request: Request) { return workspaceStyles(request, settings.handle) } }
}
