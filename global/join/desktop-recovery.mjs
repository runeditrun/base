import { lstat, readFile, readlink, realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { launcherScript } from '../cli/layout.mjs';
import { ownManifest, ownRoot, packageDigest } from '../package-info.mjs';
import { starterConfig } from './verified-starter.mjs';

// packageDigest of the published desktop packages, paired with the revision
// each installed. Neither the directory's short suffix nor local Git HEAD is
// authority to run code. The launcher may have advanced independently.
// scripts/rer-package.mjs refuses to build until the last release has its row.
const original = '189100b7cc94c156527604d0aa3c272e7f2e9320';
export const published = new Map([
 ['0.2.239', ['7fa31dff81fbce6aa9b15928fc0a7dab0f642b34238fcd09c4f1a326f5367fa3', original]],
 ['0.2.240', ['ef263e0a61f2df99b12ec440e1dfa5cc82dfb3fd966b232c68a57591ee6eaba4', original]],
 ['0.2.241', ['7d3fb41c4e334c08d58a26c921014a5d54a7d5d71398e60b2efa85dec4de75c2', 'f3a8b109ad596b083316471502d0cc394c213756']],
 ['0.2.242', ['a1ee134f5bf35466d9585007c9d5529ec912658bb14a3ed82d9cfd962644a65b', 'f3a8b109ad596b083316471502d0cc394c213756']],
 ['0.2.243', ['d3b746aa2f89dc727cbc9fa736d7ce0f0cedaf8147205f4a3c88d3c5b946d758', '4cae4b47c3627475c7e82bb0a3e3aca754bd92f3']],
 ['0.2.244', ['0c3a47208dcc9b6480c13caecbf60eee886e47252ab664374e645ba5d1ebb420', '6fa926f5824b9c2428ce3a347bf310ebcf4d9bc4']],
 ['0.2.245', ['b341f611b829288f40212984cd87e5dd6d439465bd774758bd3552ba14a7843b', '6fa926f5824b9c2428ce3a347bf310ebcf4d9bc4']],
 ['0.2.246', ['6341ab2ef31cfc25e0590ef741c37eb8d90c68a112c5ada7dd31a6f3e7f35807', '234875d79e68b73140aaabb970a8f64dff7f7205']],
 ['0.2.247', ['5692972a318dc20427ec12c13946182362be0e370cb3aef70f62a01d73627edd', 'f612e37a2dc6fbd1c11e68481a11d6020717f9ab']],
 ['0.2.248', ['d4b0d124171ca0555158fb4567e17df13a7fff6424aa67a99b3f88a7660cc46d', '193f9f88ddc6bb1d843acdb0ddeaedd92c9658ad']],
 ['0.2.249', ['cc89e8afb20f717ea3671a3bdb410bce8ee29af56d46665568be869ab008d2bf', '193f9f88ddc6bb1d843acdb0ddeaedd92c9658ad']],
 ['0.2.250', ['ccd7533cfc19a08668adcc054ac2b198e18b37bbcc820512077f9a47c95f1528', '193f9f88ddc6bb1d843acdb0ddeaedd92c9658ad']],
 ['0.2.251', ['3d9af6329a8327862b2d387050cd94ed81418815fa27c80b18763739dc01c307', '193f9f88ddc6bb1d843acdb0ddeaedd92c9658ad']],
 ['0.2.252', ['e43bdab559f4e3348cc6ef98c5b17c1b4ca027441f08adc976fbf038c72f93ec', '193f9f88ddc6bb1d843acdb0ddeaedd92c9658ad']],
 ['0.2.253', ['2713b9ed531350a367fe067ac972980d72015b1296f1e624395674a4b227a266', 'bdc52b316477adab05e4b61093828f93ac58d0b0']],
 ['0.2.254', ['c28349fcbb934c42f9414b9a313d69998b9e0ab9845a301dcd1363c4dec69058', '92334395abdaa7b2ea5ed2125b74ffa35c059ade']],
 ['0.2.255', ['bf5b6ddf17b12e12d29368a657edda6e0e1f83dbf0afb0d9c892cdac4d12db2f', '8a4edabdf5771ed61a382b278e7725b5f85bccef']],
 ['0.2.256', ['65506200adcf28bf8e98d02ef04399beac54179a6e127f1b65434931921da0d7', '52e31f6367dd5c0d92d2ba6b839b9258a0018805']],
 ['0.2.257', ['7b27bac332dfa97be188c0a15f19bf05e7986b4452bae87deab89c1aa71804ec', '6a40ed1d57653916865dfbd2e1b5f7335419d638']],
 ['0.2.258', ['0ece2c98b15d46cf2f379d3f0789d520d4ea2f247576220fa98a66f4e9f1ed29', '85176a3c3d67b7aee7737182e17521bc1c17c587']],
 ['0.2.259', ['ab7f4397bcb6bb10f843041aee2566f20bbf883b2ecb9b0426973977f0104586', '85176a3c3d67b7aee7737182e17521bc1c17c587']],
 ['0.2.260', ['28c6ed07aa93239e5646a03f9fe4941263a5cd3687350fd89e562a58e9cb9c8e', '85176a3c3d67b7aee7737182e17521bc1c17c587']],
 ['0.2.261', ['f9b224a4cc81e794ba038344be518733e47c5240b15b3bab93cd5aed590a7efe', '85176a3c3d67b7aee7737182e17521bc1c17c587']],
 ['0.2.262', ['6df561cd2bf9f662ece33958de464ca1b938091fbf889fdff65f2385f1de1c69', '85176a3c3d67b7aee7737182e17521bc1c17c587']],
 ['0.2.263', ['c32cc76f39b4a4e905e537f4bb56c2e30b37214d75813b5674e9db996806acd2', '85176a3c3d67b7aee7737182e17521bc1c17c587']],
 ['0.2.264', ['51485200a8a17ae8a9f361fafdccb70728afd07e8a108ea448c7767a194308ae', '85176a3c3d67b7aee7737182e17521bc1c17c587']],
 ['0.2.265', ['b81cdbb6a472f78d2d21280b7f3737850caf4c6ef88f4cf28ae01bbd9cf5207d', '85176a3c3d67b7aee7737182e17521bc1c17c587']],
 ['0.2.266', ['dfe9b1545d3aeea3f3c5642e3ae89bde8645f0f49984c419abf35b65d5425b96', '85176a3c3d67b7aee7737182e17521bc1c17c587']],
 ['0.2.267', ['c8c08a4eea4bece98958ab12077fc63df17d9546a69a90e1fd01fef0c7c9cd31', '85176a3c3d67b7aee7737182e17521bc1c17c587']],
 ['0.2.268', ['a1bf35170a4acfd8f1272b88ef8a42a71c0c9e092023553927defff95925f017', '85176a3c3d67b7aee7737182e17521bc1c17c587']],
 ['0.2.269', ['177d9e7ef1290155a557798b0ec04398f38bda6a20f0d66ffe21ce12d3b31dd6', '85176a3c3d67b7aee7737182e17521bc1c17c587']],
 ['0.2.270', ['344c6df12b942f0a9e1667460467675546c2dfc79e5e1c2a84a642928509e536', '85176a3c3d67b7aee7737182e17521bc1c17c587']],
 ['0.2.271', ['eb677a5ac252c41457215d638d03c6925934a774516bb5bd3c4f7a2b71fbe845', '85176a3c3d67b7aee7737182e17521bc1c17c587']],
 ['0.2.272', ['f1547464836f3f68e64631e5acbf161e3fe91fa6b5eb1e7906975d5f3b3c3eb3', '85176a3c3d67b7aee7737182e17521bc1c17c587']],
 ['0.2.273', ['3e125460b59e14becc1148c1b3e71c5a9dc3897f8361436eb3d9209a696468d2', 'db83827a6924a0c9f8e9269953b77d237b91b86c']],
 ['0.2.274', ['f0c957c036f9dd1db2ff7db2a5e4ff1287e6c8e7b1871fdcabdf51280bb06c67', 'db83827a6924a0c9f8e9269953b77d237b91b86c']],
 ['0.2.275', ['63d8b1885dfc601deb190a7cf63d89db6f6f09d03e62bbf57996779f5b02fa69', 'db83827a6924a0c9f8e9269953b77d237b91b86c']],
 ['0.2.276', ['ea777801e315a5ceb3d2c6b1de3e26685be98d6cf9466bd2a9bae87d96fa578f', 'db83827a6924a0c9f8e9269953b77d237b91b86c']],
 ['0.2.277', ['34d04809026400c35cc2500af1b311fd71043b49e46447b65a27c8ec00564c3b', '4d87ae8b94aeb5dd39878e4e16d5193b42ab7fff']],
 ['0.2.278', ['8012024e0e79335ad6cf81f6e5143486a71da6c6073fa58b32d00457368e3c06', '4d87ae8b94aeb5dd39878e4e16d5193b42ab7fff']],
 ['0.2.279', ['c10af607f8f23c2ca8d5fb0b816edc23fddb6d580d15ecf71e3d5f0e8ef968a7', '24b56aa5924d8f35f5feeaa17c852f2b9b4efd99']],
 ['0.2.280', ['3cc0a6ba05e44bf28a68d369b69b66320d340b129c201fcee7370111b42f4360', '4aad13e7bb6893b229cd2d35d7ee7231db0fcaa6']],
 ['0.2.281', ['09f629c3f8c4a2f991f20caab0547ac58d146926454593c71a1635844202d6a2', 'f3158b0e20b83dba8df462fc583cc7054abb87dc']],
 ['0.2.282', ['2eb27da28c948a267c44426273dcd4224603b84296a032c1231f316770973c1f', '4042060b2c188832ed439fb0a4e9cdc032abba85']],
 ['0.2.283', ['ccce97215a6886ff8d59dcc156d095944ea6ad3095212953297bcb07b0f9a3f6', '2688157ba3c35c1eecd9ca0b207bc5c7aad803f8']],
 ['0.2.284', ['8db924f0899e6101280ca01801a5d0af1ee118eab5f033005a68251c402d5a40', 'e956867d27c3644ca9d942879951c9b8f4b37a3f']],
 ['0.2.285', ['76d6c9079b1a238827215f8babf3ec9074d5d68b633ef86b5536c58304fdab12', '75d75c7d3969e325cb0c4e3b179bd2ccaced2572']],
 ['0.2.286', ['de6fe3245af70da3cef07420a762d2f0aa71543c2beee2fc98436c25afd064db', 'a0494d1724af2d1b5a4e2806960088e508193a2b']],
 ['0.2.287', ['32e2998a00656b0a89343be8d8fe7e3ab2d5d7beebe595e1462cb49e9948c6bf', 'e0b1443f07b03ee4190b737d05cb6d1bdc965672']],
 ['0.2.288', ['5f42f5e8aca3a8174699cfed0a403e0d000b92b745d58436cb5aa5867c5633e6', 'e0b1443f07b03ee4190b737d05cb6d1bdc965672']],
 ['0.2.289', ['8fdeb32425b452fb4b8c368640c56753d5c82912b6ce6d287ed7014a205d5166', 'e0b1443f07b03ee4190b737d05cb6d1bdc965672']],
 ['0.2.290', ['69e4cee9f615deb2058396b835d085b2e29ed81a627945dca21ffd42f650dc17', 'e0b1443f07b03ee4190b737d05cb6d1bdc965672']],
 ['0.2.291', ['6e6a2152e6720a589826ef3c4bedcb94f05380d83a41976074fc4e0c4b93d87c', '9f810176cfa3eab1e771ac18f15f4094050fb176']],
]);

const changed = () => Error('The saved desktop installation could not be verified. The helper and company folder were left unchanged.');

async function verifyInstalled(paths, root) {
 const version = basename(root).split('-').slice(0, -1).join('-');
 const digest = published.get(version)?.[0] ?? (version === ownManifest().version ? await packageDigest(ownRoot) : undefined);
 if (!digest || root !== join(paths.versions, version + '-' + digest.slice(0, 8)) ||
     await realpath(root) !== root || await packageDigest(root) !== digest) throw changed();
}

// Another window can have another PATH, locale or certificates, find another
// copy of node or the agent, and earlier versions saved no login name. None of
// that is trusted from the file: the caller saves this window's own, which it
// has just checked. Everything else must be what this Connect would save.
const perWindow = ['PATH', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS'];
function lasting({ node: _node, agent: { bin: _bin, ...agent } = {}, env, ...settings }) {
 return { ...settings, agent, env: Object.fromEntries(Object.entries(env ?? {}).filter(([key]) => !perWindow.includes(key))) };
}

/** Checks that the installation here is rer's own and unchanged, so an update
 * replaces nothing of anybody else's. Returns the settings to save for the rer
 * that `expected` names. */
export async function savedDesktop(file, paths, expected) {
 const saved = await starterConfig(file);
 const installed = dirname(dirname(saved.rer));
 const agent = { ...expected.agent };
 if (typeof saved.agent?.model === 'string' && saved.agent.model.trim()) agent.model = saved.agent.model;
 if (saved.agent?.home && saved.agent.home === expected.env[agent.kind === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR']) agent.home = saved.agent.home;
 const config = { ...expected, agent };
 if (!isDeepStrictEqual(lasting(saved), lasting({ ...config, rer: join(installed, 'global', 'rer.mjs') }))) throw changed();
 if (await realpath(dirname(config.harness)) !== dirname(config.harness)) throw changed();
 await verifyInstalled(paths, installed);
 const selected = await readlink(paths.current);
 const current = join(paths.data, selected);
 if (selected !== join('versions', basename(current)) || !(await lstat(paths.launcher)).isFile() ||
     await readFile(paths.launcher, 'utf8') !== launcherScript(paths.data)) throw changed();
 if (current !== installed) await verifyInstalled(paths, current);
 return config;
}
