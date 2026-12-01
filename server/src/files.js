import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { ROOT, insert, get } from './db.js';
import { fail, randomToken } from './util.js';

export const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(ROOT, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/** Multipart parser: keeps files in memory (max 5MB each, 10 files). */
export const multipart = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 10 } }).any();

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain' };

/** Persist an uploaded file with a random name and record its owner. */
export function saveFile(file, ownerType, ownerId, allowed = 'jpg,jpeg,png,pdf') {
  const ext = path.extname(file.originalname || '').slice(1).toLowerCase();
  const ok = String(allowed).split(',').map((s) => s.trim().toLowerCase());
  if (!ext || !ok.includes(ext)) fail(`${file.originalname}: only ${ok.join(', ')} files are allowed`);
  const name = `${randomToken(16)}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), file.buffer);
  insert('files', { name, original: file.originalname, mime: MIME[ext] || 'application/octet-stream', owner_type: ownerType, owner_id: ownerId });
  return name;
}

/** Can this token principal read this file? Admins/staff: yes. Users: own files only. Public files: everyone. */
export function canRead(name, principal) {
  const f = get('SELECT * FROM files WHERE name = ?', name);
  if (!f) return null;
  if (f.owner_type === 'public') return f;
  if (!principal) return null;
  if (principal.g === 'admin' || principal.g === 'staff') return f;
  if (principal.g === 'user' && f.owner_type === 'user' && f.owner_id === principal.sub) return f;
  return null;
}
