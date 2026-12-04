// Path safety: the browser may only refer to files inside the folders/files configured for courses.
import fs from 'node:fs';
import path from 'node:path';

/** Every configured location of every semester: [{root, role, courseId, semesterId, isFile}] */
export function configuredRoots(config) {
  const out = [];
  for (const s of config.semesters) {
    for (const c of s.courses) {
      if (c.scriptPath) out.push({ root: c.scriptPath, role: 'script', courseId: c.id, semesterId: s.id, isFile: true });
      if (c.sheetsFolder) out.push({ root: c.sheetsFolder, role: 'sheets', courseId: c.id, semesterId: s.id, isFile: false });
      for (const f of c.extraFolders) out.push({ root: f, role: 'extra', courseId: c.id, semesterId: s.id, isFile: false });
    }
  }
  return out;
}

export function isInside(child, parent) {
  if (child === parent) return true;
  const rel = path.relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Resolve a path sent by the browser. Returns the real path if it lies inside a configured root
 * (after resolving symlinks on both sides), otherwise throws.
 */
export async function resolveSafe(p, roots) {
  if (typeof p !== 'string' || p.length === 0 || p.length > 4096) throw new PathError('invalid path');
  if (p.includes('\0')) throw new PathError('null byte in path');
  if (!path.isAbsolute(p)) throw new PathError('path must be absolute');
  let real;
  try {
    real = await fs.promises.realpath(p);
  } catch {
    throw new PathError('file not found');
  }
  for (const r of roots) {
    let rootReal;
    try {
      rootReal = await fs.promises.realpath(r.root);
    } catch {
      continue;
    }
    if (r.isFile ? real === rootReal : isInside(real, rootReal)) return real;
  }
  throw new PathError('path outside the configured course folders');
}

export class PathError extends Error {
  constructor(msg) {
    super(msg);
    this.status = 403;
  }
}
