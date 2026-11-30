// A custom deploy hook may upload from a declaration of its own (Cradle: deploy.json and packaging.json) while rer
// reads the adapter's (deploy-owner.json). An optional secret that rer's declaration names and the person supplied,
// which the hook did not send and rer has not retired, is set on the Worker after the hook, in one new version.
// Mail credentials follow the provider the hook chose and installation keys follow their rotation: those stay the hook's.
// A switchable public setting (publicSettings) may be bound as a plain var by the hook, so it is the hook's too.
const HOOK_DECIDES = /^(?:MAIL_|SENDGRID_|RESEND_|INSTALLATION_KEY)/;

export function unsentOptionalSecrets(declaration, env, { liveSecrets = [], retiredSecrets = [] } = {}) {
 const publicSettings = Array.isArray(declaration.publicSettings) ? declaration.publicSettings : [];
 return (Array.isArray(declaration.secrets) ? declaration.secrets : []).filter(item => item?.optional === true
  && typeof item.binding === 'string' && !HOOK_DECIDES.test(item.binding) && !publicSettings.includes(item.binding)
  && typeof env[item.environment] === 'string' && env[item.environment].trim()
  && !liveSecrets.includes(item.binding) && !retiredSecrets.includes(item.binding)).map(item => item.binding);
}

export function unsentSecretsLine(names, path) {
 const them = names.length === 1 ? 'it' : 'them';
 return `Set ${names.join(', ')} on the Worker in one new version: ${path} declares ${them} optional and this deploy's environment or --env-file gives ${them}, but the seed's deploy hook did not send ${them}.`;
}
