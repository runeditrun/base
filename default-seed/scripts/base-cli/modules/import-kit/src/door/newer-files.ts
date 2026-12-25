import type { DoorRequest } from './types.ts';
import { FILE_NOT_KEPT } from './erased.ts';

export interface NewerFile { planId: string; name: string | null }
/** The applied files, newest first, that came in after `file` first did: after
 * that one plan, or after the first applied plan of the same exact bundle.
 * Empty when the lineage never applied it, or nothing came after it. An erasure
 * can retire a file's whole job: that file still counts as brought in, but is
 * not named as one to undo, since nothing of it is left to undo. */
export async function newerFiles(request: DoorRequest, headId: string | null, file: {planId: string} | {bundleSha256: string}): Promise<NewerFile[]> {
  if (!headId) return [];
  const {results} = await request.options.database.prepare(`WITH RECURSIVE lineage(id,previous_id,bundle,age) AS (
      SELECT id,previous_id,bundle_sha256,0 FROM ik_door_plans WHERE id=? AND installation_id=? AND namespace=?
      UNION ALL SELECT p.id,p.previous_id,p.bundle_sha256,l.age+1 FROM lineage l JOIN ik_door_plans p ON p.id=l.previous_id),
    applied AS (SELECT l.*,j.id AS job FROM lineage l JOIN ik_door_plans p ON p.id=l.id LEFT JOIN ik_jobs j ON j.id=p.job_id
      WHERE j.state='completed' OR p.job_id IS NOT NULL AND j.id IS NULL)
    SELECT a.id AS planId,(SELECT u.name FROM ik_door_uploads u WHERE u.installation_id=? AND u.namespace=? AND u.bundle_sha256=a.bundle AND u.name<>'${FILE_NOT_KEPT}' ORDER BY u.rowid DESC LIMIT 1) AS name
    FROM applied a WHERE a.job IS NOT NULL AND a.age<(SELECT max(f.age) FROM applied f WHERE ${'planId' in file ? 'f.id' : 'f.bundle'}=?) ORDER BY a.age`)
    .bind(headId, request.access.installationId, request.access.namespace, request.access.installationId, request.access.namespace,
      'planId' in file ? file.planId : file.bundleSha256).all<NewerFile>();
  return results;
}
const named = (files: NewerFile[]): string => {
  const names = [...new Set(files.flatMap(file => file.name ? [`"${file.name}"`] : []))].join(', ');
  return files.length > 1 ? `${files.length} newer files${names ? ` (${names})` : ''}` : `a newer file${names ? `, ${names},` : ''}`;
};
const goBack = (files: NewerFile[]) => `To go back to this file's values instead, undo the newer ${files.length > 1 ? 'files first, newest first' : 'file first'}.`;
/** For a preview: which newer files a catch-up of an earlier one leaves standing. */
export const keptNewer = (files: NewerFile[], count: number) => ({files,
  reason: `This file was brought in before, and ${named(files)} changed ${count} of its records since, so ${count === 1 ? 'that record keeps' : 'those records keep'} the newer values. ${goBack(files)}`});
/** For an applied file that is no longer the latest: why applying it again does nothing, and what does. */
export const supersededFile = (files: NewerFile[]) => ({files,
  reason: `This file is already in, and ${named(files)} came in after it, so it is not applied again. To bring it in once more, plan it as a catch-up (catchup: true): records changed by a newer file keep their newer values and are counted as kept. ${goBack(files)}`});
