// A lost terminal event says nothing about whether the provider committed the change.
export const mutatingDeploy = options => options.verb === 'deploy' && !options.dryRun && !options.site && !options.demo;
export const reconcileDeployment = [
 'The Worker may already be serving, but verification is incomplete. Keep the deployment record. Do not redeploy, remove or roll back while the outcome is uncertain.',
 'Use read-only checks in the same account and environment. Compare the complete live schedule set with the declaration. Compare Worker settings, bindings, deployment ID, sole 100% version and etag with the intended build and available record. Compare /health with its source, fingerprint and version. Check each declared Worker.'
].join('\n');

export function interruptedCommand(options, message) {
 return mutatingDeploy(options) ? message + '\nThe deployment outcome is unknown. ' + reconcileDeployment : message;
}
