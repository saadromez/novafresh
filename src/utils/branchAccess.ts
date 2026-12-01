/**
 * Branch scoping utilities.
 * - Admin (and non-Supervisor users explicitly set to 'ALL') can access all branches.
 * - Supervisors are ALWAYS restricted to their assigned branch IDs (never 'ALL').
 *   If a Supervisor account has no specific branch assigned (e.g., empty or 'ALL'),
 *   it falls back strictly to the active terminal's branch ID.
 */

export function getAllowedBranchIds(user: any, fallbackBranchId?: string): string[] | null {
  if (!user) return null;
  const role = String(user.role || '').trim().toLowerCase();
  if (role === 'admin') return null;

  const rawBranch = String(user.branch_id || '').trim();
  const parsed = rawBranch
    .split(',')
    .map(b => b.trim())
    .filter(b => b && b.toUpperCase() !== 'ALL');

  if (parsed.length > 0) {
    return parsed;
  }

  if (role === 'supervisor') {
    return [fallbackBranchId || 'BR-MAIN'];
  }

  return null;
}

export function isBranchAllowed(
  user: any,
  targetBranchId: string | null | undefined,
  fallbackBranchId?: string
): boolean {
  const allowed = getAllowedBranchIds(user, fallbackBranchId);
  if (!allowed) return true;
  const normalizedTarget = String(targetBranchId || fallbackBranchId || 'BR-MAIN').trim().toLowerCase();
  return allowed.some(b => b.toLowerCase() === normalizedTarget);
}

export function isProductBranchAllowed(
  user: any,
  productBranchId: string | null | undefined,
  fallbackBranchId?: string
): boolean {
  const allowed = getAllowedBranchIds(user, fallbackBranchId);
  if (!allowed) return true;
  const raw = String(productBranchId || '').trim();
  if (!raw || raw.toUpperCase() === 'ALL') return true;
  return allowed.some(b => b.toLowerCase() === raw.toLowerCase());
}
