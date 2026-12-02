import { HeadContent, Outlet, Scripts, createRootRoute } from '@tanstack/react-router'
import branding from '../branding.json'
import { fontLinks } from '../base/font-head'
import { pageStyle } from '../base/page-style'
import { introCss, introGuardScript } from '../base/hydration/intro-guard'
import { ink } from '../base/theme-frame'

// Hydration units (src/base/hydration/README.md): every page section and any
// root chrome sits in a HydrationUnit. Never set shellComponent, wrapInSuspense
// or pendingComponent on this root route. The browser title is the name setup
// saves in src/branding.json; never write the product name here. Setup's colour
// is the accent every page reads (var(--rer-accent)); this rule follows the
// theme so no stylesheet sets the accent itself.
const brandStyle = `:root:root{--rer-brand-accent:${branding.primaryColor};--rer-brand-accent-text:${ink(branding.primaryColor)};--rer-accent:var(--rer-brand-accent);--rer-accent-text:var(--rer-brand-accent-text)}`
export const Route = createRootRoute({
  head: () => ({ meta: [{ charSet: 'utf-8' }, { name: 'viewport', content: 'width=device-width, initial-scale=1' }, { title: branding.name }] }),
  notFoundComponent: () => <h1>Not found</h1>,
  component: () => <html lang="en"><head>
    {fontLinks.map(link => <link key={link.href} {...link} />)}
    <link rel="stylesheet" href="/rer-theme.css" />
    <style>{brandStyle}</style>
    <HeadContent />
    <script dangerouslySetInnerHTML={{ __html: introGuardScript }} />
    <style>{introCss}</style>
    <style>{pageStyle}</style>
  </head><body><Outlet /><Scripts /></body></html>,
})
