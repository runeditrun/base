import { rerInvocation } from './shared.mjs';
import {adoptEdition} from '../edition-authoring/adopt.mjs';
import {resolve} from 'node:path';
import {refreshCopies, options as copyOptions} from '../edition-authoring/base-copies.mjs';
import {refuse, invalid} from './errors.mjs';
import {printBrandReport} from '../edition-authoring/brand-literals.mjs';

export function authoringCommand(options) {
 if (options.verb === 'refresh-base' && !options.ref) throw invalid(`Provide --ref with the full immutable Base commit. Run ${rerInvocation()} refresh-base --help.`);
 try {
  if (options.verb === 'adopt-edition') return adoptEdition(options.cwd);
  // A refresh lists the seed's own brand literals on stderr (a report; it never fails the refresh).
  const refreshed = refreshCopies(options.cwd, copyOptions([
   ...(options.editionMigration ? options.editionMigration.split(',').flatMap(id => ['--edition-migration', id]) : []),
   ...(options.copy ? options.copy.split(',').flatMap(name => ['--copy', name]) : []),
   options.ref, '--record', options.record ?? 'base-copies.json',
   ...(options.base ? ['--base', resolve(options.cwd, options.base)] : []),
   ...(options.baseArchive ? ['--base-archive', resolve(options.cwd, options.baseArchive)] : []), ...(options.offline ? ['--offline'] : []), ...(options.fromApi ? ['--from-api'] : []),
  ], 1));
  printBrandReport(options.cwd);
  return refreshed;
 } catch (error) { throw refuse(error.message); }
}
