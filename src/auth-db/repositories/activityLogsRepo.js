import crypto from 'node:crypto';
import { nowIso } from '../db.js';

const SENSITIVE_META_KEY = /secret|private_?key|token|password|credential|service_?account_?json/i;

function sanitizeMetadata(meta) {
  if (!meta || typeof meta !== 'object') return {};
  const clean = {};
  for (const [key, value] of Object.entries(meta)) {
    if (SENSITIVE_META_KEY.test(key)) continue;
    if (value === undefined) continue;
    clean[key] = value;
  }
  return clean;
}

function parseJsonSafe(raw) {
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}

function mapRow(row) {
  if (!row) return null;
  const metaObj = parseJsonSafe(row.meta && row.meta !== '{}' ? row.meta : row.metadata_json);
  const driveFileId =
    row.drive_file_id || (row.entity_type === 'drive_file' ? row.entity_id : null) || null;
  return {
    id: row.id,
    project_id: row.project_id || null,
    projectId: row.project_id || null,
    project_name: row.project_name || null,
    projectName: row.project_name || null,
    actor_id: row.actor_id || null,
    actorId: row.actor_id || null,
    actor_name: row.actor_name,
    actorName: row.actor_name,
    action: row.action,
    drive_file_id: driveFileId,
    driveFileId,
    meta: metaObj,
    metadata: metaObj,
    entity_type: row.entity_type,
    entityType: row.entity_type,
    entity_id: row.entity_id || null,
    entityId: row.entity_id || null,
    summary: row.summary,
    created_at: row.created_at,
    createdAt: row.created_at,
  };
}

export function createActivityLogsRepo(db) {
  const insertStmt = db.prepare(`
    INSERT INTO activity_logs (
      id, project_id, actor_id, actor_name, action,
      drive_file_id, meta, entity_type, entity_id,
      summary, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const getByIdStmt = db.prepare(`
    SELECT a.*, p.name AS project_name
    FROM activity_logs a
    LEFT JOIN projects p ON p.id = a.project_id
    WHERE a.id = ?
  `);

  function record({
    projectId = null,
    actorId = null,
    actorName = 'Sistem',
    action,
    driveFileId = null,
    entityType = 'system',
    entityId = null,
    summary = '',
    meta = null,
    metadata = null,
    createdAt = null,
  }) {
    const id = `log_${crypto.randomUUID().slice(0, 12)}`;
    const timestamp = createdAt || nowIso();
    const cleanMeta = JSON.stringify(sanitizeMetadata(meta || metadata || {}));
    const resolvedDriveFileId =
      driveFileId || (entityType === 'drive_file' ? entityId : null) || null;

    insertStmt.run(
      id,
      projectId || null,
      actorId || null,
      String(actorName || 'Sistem'),
      String(action || 'unknown'),
      resolvedDriveFileId,
      cleanMeta,
      String(entityType || 'system'),
      entityId || resolvedDriveFileId || null,
      String(summary || ''),
      cleanMeta,
      timestamp
    );
    return mapRow(getByIdStmt.get(id));
  }

  function list({ projectId = null, entityType = null, action = null, limit = 100 } = {}) {
    const clauses = [];
    const params = [];

    if (projectId) {
      clauses.push('a.project_id = ?');
      params.push(projectId);
    }
    if (entityType) {
      clauses.push('a.entity_type = ?');
      params.push(entityType);
    }
    if (action) {
      clauses.push('a.action = ?');
      params.push(action);
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const safeLimit = Math.max(1, Math.min(500, Number.parseInt(String(limit), 10) || 100));
    params.push(safeLimit);

    const stmt = db.prepare(`
      SELECT a.*, p.name AS project_name
      FROM activity_logs a
      LEFT JOIN projects p ON p.id = a.project_id
      ${where}
      ORDER BY a.created_at DESC, a.rowid DESC
      LIMIT ?
    `);
    return stmt.all(...params).map(mapRow);
  }

  return { record, list };
}
