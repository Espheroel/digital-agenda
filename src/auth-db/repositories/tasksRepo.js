import crypto from 'node:crypto';
import { nowIso } from '../db.js';
import { TASK_PRIORITIES, normalizeTaskStatus } from '../schema.js';

function normalizeDueDate(value) {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

function mapSubtask(row) {
  return {
    id: row.id,
    task_id: row.task_id,
    taskId: row.task_id,
    title: row.title,
    done: Boolean(row.done),
    position: Number(row.position || 0),
    created_at: row.created_at,
    createdAt: row.created_at,
  };
}

function mapRow(row, subtasks = []) {
  if (!row) return null;
  const assigneeText = row.resolved_assignee || row.assignee || '';
  const status = normalizeTaskStatus(row.status, 'todo') || 'todo';
  const subtaskDoneCount = subtasks.filter((s) => s.done).length;
  return {
    id: row.id,
    project_id: row.project_id,
    projectId: row.project_id,
    project_name: row.project_name || null,
    projectName: row.project_name || null,
    title: row.title,
    description: row.description,
    status,
    priority: row.priority,
    assignee: assigneeText,
    assigneeName: assigneeText || null,
    assignee_id: row.assignee_id || null,
    assigneeId: row.assignee_id || null,
    assigneeColor: row.assignee_color || '#64748b',
    due_date: row.due_date || null,
    dueDate: row.due_date || null,
    subtasks,
    subtask_count: subtasks.length,
    subtaskCount: subtasks.length,
    subtask_done_count: subtaskDoneCount,
    subtaskDoneCount,
    created_by: row.created_by || null,
    createdBy: row.created_by || null,
    created_at: row.created_at,
    createdAt: row.created_at,
    updated_at: row.updated_at,
    updatedAt: row.updated_at,
  };
}

const BASE_SELECT = `
  SELECT
    t.*,
    p.name AS project_name,
    COALESCE(NULLIF(t.assignee, ''), u.name, '') AS resolved_assignee,
    u.avatar_color AS assignee_color
  FROM tasks t
  LEFT JOIN projects p ON p.id = t.project_id
  LEFT JOIN users u ON u.id = t.assignee_id
`;

export function createTasksRepo(db) {
  const getByIdStmt = db.prepare(`${BASE_SELECT} WHERE t.id = ?`);
  const userNameByIdStmt = db.prepare(`SELECT name FROM users WHERE id = ?`);

  const insertStmt = db.prepare(`
    INSERT INTO tasks (
      id, project_id, title, description, status, priority,
      assignee, assignee_id, due_date, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const updateStmt = db.prepare(`
    UPDATE tasks
    SET title = ?, description = ?, status = ?, priority = ?,
        assignee = ?, assignee_id = ?, due_date = ?, updated_at = ?
    WHERE id = ?
  `);
  const deleteStmt = db.prepare(`DELETE FROM tasks WHERE id = ?`);

  const subtasksByTaskStmt = db.prepare(
    `SELECT * FROM task_subtasks WHERE task_id = ? ORDER BY position ASC, created_at ASC`
  );
  const getSubtaskByIdStmt = db.prepare(`SELECT * FROM task_subtasks WHERE id = ?`);
  const insertSubtaskStmt = db.prepare(`
    INSERT INTO task_subtasks (id, task_id, title, done, position, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const updateSubtaskStmt = db.prepare(
    `UPDATE task_subtasks SET title = ?, done = ? WHERE id = ?`
  );
  const deleteSubtaskStmt = db.prepare(`DELETE FROM task_subtasks WHERE id = ?`);
  const nextSubtaskPosStmt = db.prepare(
    `SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM task_subtasks WHERE task_id = ?`
  );

  function resolveAssigneeName(assignee, assigneeId) {
    const cleanText = String(assignee || '').trim();
    if (cleanText) return cleanText;
    if (assigneeId) {
      const user = userNameByIdStmt.get(assigneeId);
      if (user?.name) return user.name;
    }
    return '';
  }

  function list({ projectId = null, status = null, assigneeId = null, q = null } = {}) {
    const clauses = [];
    const params = [];

    if (projectId) {
      clauses.push('t.project_id = ?');
      params.push(projectId);
    }
    if (status) {
      const normalized = normalizeTaskStatus(status, null);
      if (normalized) {
        clauses.push('t.status = ?');
        params.push(normalized);
      }
    }
    if (assigneeId) {
      clauses.push('t.assignee_id = ?');
      params.push(assigneeId);
    }
    if (q && String(q).trim()) {
      const like = `%${String(q).trim()}%`;
      clauses.push('(t.title LIKE ? OR t.description LIKE ? OR p.name LIKE ? OR t.assignee LIKE ?)');
      params.push(like, like, like, like);
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const stmt = db.prepare(`
      ${BASE_SELECT}
      ${where}
      ORDER BY (t.due_date IS NULL) ASC, t.due_date ASC, t.created_at DESC
    `);
    const rows = stmt.all(...params);
    if (!rows.length) return [];
    const placeholders = rows.map(() => '?').join(',');
    const subRows = db
      .prepare(
        `SELECT * FROM task_subtasks WHERE task_id IN (${placeholders}) ORDER BY position ASC, created_at ASC`
      )
      .all(...rows.map((r) => r.id));
    const grouped = new Map();
    for (const s of subRows) {
      if (!grouped.has(s.task_id)) grouped.set(s.task_id, []);
      grouped.get(s.task_id).push(mapSubtask(s));
    }
    return rows.map((row) => mapRow(row, grouped.get(row.id) || []));
  }

  function getById(taskId) {
    if (!taskId) return null;
    const row = getByIdStmt.get(taskId);
    if (!row) return null;
    const subtasks = subtasksByTaskStmt.all(taskId).map(mapSubtask);
    return mapRow(row, subtasks);
  }

  function create({
    id = null,
    projectId,
    title,
    description = '',
    status = 'todo',
    priority = 'ORTA',
    assignee = '',
    assigneeId = null,
    dueDate = null,
    createdBy = null,
    createdAt = null,
  }) {
    const cleanTitle = String(title ?? '').trim();
    if (!cleanTitle) {
      throw new Error('Görev başlığı zorunludur.');
    }
    const cleanStatus = normalizeTaskStatus(status, 'todo') || 'todo';
    const cleanPriority = TASK_PRIORITIES.includes(priority) ? priority : 'ORTA';
    const taskId = id || `tsk_${crypto.randomUUID().slice(0, 12)}`;
    const timestamp = createdAt || nowIso();
    const resolvedAssignee = resolveAssigneeName(assignee, assigneeId);

    insertStmt.run(
      taskId,
      projectId,
      cleanTitle,
      String(description ?? '').trim(),
      cleanStatus,
      cleanPriority,
      resolvedAssignee,
      assigneeId || null,
      normalizeDueDate(dueDate),
      createdBy || null,
      timestamp,
      timestamp
    );
    return getById(taskId);
  }

  function update(taskId, patch = {}) {
    const existing = getById(taskId);
    if (!existing) return null;

    const nextTitle = patch.title !== undefined ? String(patch.title).trim() : existing.title;
    if (!nextTitle) {
      throw new Error('Görev başlığı boş olamaz.');
    }
    const nextDescription =
      patch.description !== undefined ? String(patch.description).trim() : existing.description;
    const nextStatus =
      patch.status !== undefined
        ? normalizeTaskStatus(patch.status, null) || existing.status
        : existing.status;
    const nextPriority =
      patch.priority !== undefined && TASK_PRIORITIES.includes(patch.priority)
        ? patch.priority
        : existing.priority;
    const nextAssigneeId =
      patch.assigneeId !== undefined ? patch.assigneeId || null : existing.assignee_id;
    const nextAssignee =
      patch.assignee !== undefined || patch.assigneeId !== undefined
        ? resolveAssigneeName(patch.assignee, nextAssigneeId)
        : existing.assignee;
    const nextDueDate =
      patch.dueDate !== undefined ? normalizeDueDate(patch.dueDate) : existing.due_date;

    updateStmt.run(
      nextTitle,
      nextDescription,
      nextStatus,
      nextPriority,
      nextAssignee,
      nextAssigneeId,
      nextDueDate,
      nowIso(),
      taskId
    );
    return getById(taskId);
  }

  function remove(taskId) {
    const result = deleteStmt.run(taskId);
    return result.changes > 0;
  }

  function addSubtask({ id = null, taskId, title }) {
    const cleanTitle = String(title ?? '').trim();
    if (!cleanTitle) throw new Error('Alt görev başlığı zorunludur.');
    const existingTask = getByIdStmt.get(taskId);
    if (!existingTask) return null;
    const subId = id || `sub_${crypto.randomUUID().slice(0, 12)}`;
    const pos = nextSubtaskPosStmt.get(taskId)?.next_pos ?? 0;
    insertSubtaskStmt.run(subId, taskId, cleanTitle, 0, pos, nowIso());
    return mapSubtask(getSubtaskByIdStmt.get(subId));
  }

  function getSubtaskById(subtaskId) {
    if (!subtaskId) return null;
    const row = getSubtaskByIdStmt.get(subtaskId);
    return row ? mapSubtask(row) : null;
  }

  function updateSubtask(subtaskId, patch = {}) {
    const existing = getSubtaskByIdStmt.get(subtaskId);
    if (!existing) return null;
    const nextTitle = patch.title !== undefined ? String(patch.title).trim() : existing.title;
    if (!nextTitle) throw new Error('Alt görev başlığı boş olamaz.');
    const nextDone = patch.done !== undefined ? (patch.done ? 1 : 0) : existing.done;
    updateSubtaskStmt.run(nextTitle, nextDone, subtaskId);
    return mapSubtask(getSubtaskByIdStmt.get(subtaskId));
  }

  function deleteSubtask(subtaskId) {
    const res = deleteSubtaskStmt.run(subtaskId);
    return res.changes > 0;
  }

  return {
    list,
    getById,
    create,
    update,
    delete: remove,
    addSubtask,
    getSubtaskById,
    updateSubtask,
    deleteSubtask,
  };
}
