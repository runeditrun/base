// A pinned cli/deploy-settings.mjs (0.2.194 through 0.2.221, pinned-deploy-kit.mjs) resolves here: this launcher's setting
// kinds and notice, so a deploy names each setting it leaves out, while the declaration still loads through the pin's own
// deploy command. `pinned` is the pinned file's URL; its query keeps it from resolving back here.
const pinned = await import(`${new URL(import.meta.url).searchParams.get('pinned')}?pinned`);

export * from '../../cli/deploy-settings.mjs';

export async function declaredSettings(project, options) {
 const declared = await pinned.declaredSettings(project, options);
 return declared.declaration ? { ...declared, worker: project.adapter?.deploy?.managesHostedOwner === true } : declared;
}
