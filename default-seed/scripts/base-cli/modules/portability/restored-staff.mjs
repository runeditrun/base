import { all, quote } from './storage.mjs';

// Restored staff need a new invite. An archive is the same business, but not
// proof that a restored address belongs to someone on this installation, and no
// restored link, session or provider binding may admit them here. When a policy
// carries operator-auth's operators, every restored operator except the
// restored owner claim (the one person ordinary native sign-in recovers) and
// local dev personas lands inactive with an invitation-cancellation marker:
// sign-in refuses, Reactivate refuses (`invitation_required`), and the normal
// invite reopens the same operator id and role. Accepting it is the proof that
// re-links them, so every record that names the operator is theirs again.
const PERSONA = "lower(email) LIKE '%@dev.localhost'";

const tableExists = async (db, name) => (await all(db, "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", name)).length > 0;
const shaped = (targets, name, columns) => columns.every(column => targets.find(t => t.name === name)?.columns.some(c => c.name === column));

function heldWhere(operators, bootstrap) {
 const claim = bootstrap ? ` AND id NOT IN (SELECT claim_id FROM ${quote(bootstrap)})` : '';
 // Co-owners are held only beside an active restored claim holder: the last
 // active owner is never deactivated, and that owner is the way back in.
 const owners = bootstrap ? ` OR EXISTS(SELECT 1 FROM ${quote(bootstrap)} b JOIN ${quote(operators)} c ON c.id=b.claim_id WHERE c.role='owner' AND c.status='active')` : '';
 return `NOT (${PERSONA})${claim} AND (role!='owner'${owners})`;
}

// Reads the staged copies; returns the statements for the restore batch (run
// after the destination's triggers are back) and how many people they hold.
export async function restoredStaffHold(db, targets, copies) {
 if (!copies.oa_operators || !shaped(targets, 'oa_operators', ['id', 'email', 'role', 'status'])) return { held: 0, statements: [] };
 const bootstrap = await tableExists(db, 'oa_bootstrap') ? 'oa_bootstrap' : null;
 const stagedBootstrap = copies.oa_bootstrap ?? bootstrap;
 const [{ held }] = await all(db, `SELECT COUNT(*) AS held FROM ${quote(copies.oa_operators)} WHERE ${heldWhere(copies.oa_operators, stagedBootstrap)}`);
 if (!held) return { held: 0, statements: [] };
 const where = heldWhere('oa_operators', bootstrap);
 const statements = [db.prepare(`UPDATE oa_operators SET status='inactive' WHERE status!='inactive' AND ${where}`)];
 if (shaped(targets, 'oa_operators', ['version']) && await tableExists(db, 'oa_invitation_cancellations')) statements.push(db.prepare(`INSERT INTO oa_invitation_cancellations(operator_id,operator_version)
  SELECT id,version FROM oa_operators WHERE ${where}
  ON CONFLICT(operator_id) DO UPDATE SET operator_version=excluded.operator_version`));
 return { held, statements };
}
