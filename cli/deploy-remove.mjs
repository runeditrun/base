const size = bytes => {
 const units = ['bytes', 'KB', 'MB', 'GB'];
 let value = bytes, unit = 0;
 while (value >= 1000 && unit < units.length - 1) { value /= 1000; unit++; }
 return `${unit ? value.toFixed(1) : value} ${unit || value !== 1 ? units[unit] : 'byte'}`;
};
export const fileCount = ({ files, more }) => `${more ? 'more than ' : ''}${files} file${files === 1 ? '' : 's'}`;

/** What `rer deploy --remove` would delete, one line each (installation-remove.mjs removalPlan). */
export function removalPlanLines(plan) {
 const state = item => item.gone ? '; already gone' : item.unowned ? `; not proven to be the one rer created (${item.unowned}), so --remove stops here and deletes nothing`
  : item.unconfirmed ? '; its creation was never confirmed, so --remove deletes it only if it is empty' : '';
 const lines = [
  ...plan.workers.map(item => `Worker: ${item.name}, with its Durable Objects${state(item)}`),
  ...(plan.origin ? [`Address: ${plan.origin}`] : []),
  ...plan.d1.map(item => `Database: ${item.name}${item.bytes === undefined ? '' : `, ${size(item.bytes)}`}${state(item)}`),
  ...plan.r2.map(item => `Bucket: ${item.name}${item.files === undefined ? '' : `, ${fileCount(item)}`}${state(item)}`),
  ...plan.kv.map(item => `KV namespace: ${item.name}${state(item)}`),
  ...plan.queues.map(item => `Queue: ${item.name}, with any messages in it${state(item)}`),
 ];
 return [
  `--remove would delete this from the ${plan.environment} environment. This is a dry run: nothing was deleted.`,
  ...(lines.length ? lines : ['Nothing: the deployment record names no Worker, database, bucket or queue.']).map(line => `  ${line}`),
  plan.providerChecked ? 'Read from the deployment record and from Cloudflare.'
   : 'Read from the deployment record only: Cloudflare was not asked, because CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are not both set. Set them to see sizes, file counts and what still exists.',
 ];
}
