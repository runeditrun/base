// The seed's declared theme (public/rer-theme.css), as Base frames link it.
import brand from '../../branding.json'

export const theme = { href: '/rer-theme.css', productName: brand.name,
  accentColor: brand.primaryColor ?? undefined, logoUrl: brand.logoUrl ?? undefined } as const
