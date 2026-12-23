import { escapeHtml, formatDateOnly, formatDateTime, todayIsoDate } from './utils.js';

const SEEN_STORAGE_KEY = 'ajanda_notif_seen_at';

function normalizeFold(value) {
  return String(value || '')
    .toLocaleLowerCase('tr-TR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i');
}

export function renderTextWithMentions(text) {
  const escaped = escapeHtml(text || '');
  return escaped.replace(/(^|[\s(])(@[A-Za-zÇĞİÖŞÜçğıöşü0-9._-]{2,32})/g, '$1<span class="mention-chip">$2</span>');
}

export function textMentionsUser(text, user) {
  if (!text || !user?.name) return false;
  const normalizedText = normalizeFold(text);
  const firstName = normalizeFold(user.name.split(/\s+/)[0]);
  const fullCompact = normalizeFold(user.name.replace(/\s+/g, ''));
  if (firstName.length >= 2 && normalizedText.includes(`@${firstName}`)) return true;
  if (fullCompact.length >= 2 && normalizedText.includes(`@${fullCompact}`)) return true;
  return false;
}

export function getLastSeenAt() {
  try {
    return localStorage.getItem(SEEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function markAllNotificationsSeen() {
  try {
    localStorage.setItem(SEEN_STORAGE_KEY, new Date().toISOString());
  } catch {
    // ignore
  }
}

export function buildNotifications(state) {
  const user = state.user;
  if (!user) return [];

  const today = todayIsoDate();
  const items = [];
  const seenTaskIds = new Set();
  const myId = user.id || '';
  const myName = normalizeFold(user.name);

  const allTasks = [...(state.agendaTasks || []), ...(state.projectTasks || [])];
  for (const t of allTasks) {
    if (seenTaskIds.has(t.id)) continue;
    seenTaskIds.add(t.id);
    if (t.status === 'done') continue;
    const due = t.due_date || t.dueDate;
    const isMine =
      (myId && (t.assignee_id === myId || t.assigneeId === myId)) ||
      (myName && normalizeFold(t.assignee || t.assigneeName) === myName);

    if (due && due < today && isMine) {
      items.push({
        id: `overdue_${t.id}`,
        kind: 'overdue',
        badge: 'Gecikti',
        badgeClass: 'badge-red',
        title: t.title,
        subtitle: `Son teslim: ${formatDateOnly(due)} · ${t.project_name || t.projectName || 'Proje'}`,
        at: `${due}T23:59:59.000Z`,
        urgent: true,
        task: t,
      });
    } else if (due && due === today && isMine) {
      items.push({
        id: `today_${t.id}`,
        kind: 'today',
        badge: 'Bugün',
        badgeClass: 'badge-amber',
        title: t.title,
        subtitle: `Bugün teslim · ${t.project_name || t.projectName || 'Proje'}`,
        at: `${due}T09:00:00.000Z`,
        urgent: true,
        task: t,
      });
    }
  }

  for (const idea of state.ideas || []) {
    for (const c of idea.comments || []) {
      if (textMentionsUser(c.body, user)) {
        items.push({
          id: `mention_cmt_${c.id}`,
          kind: 'mention',
          badge: '@Bahsetme',
          badgeClass: 'badge-violet',
          title: `${c.author_name || c.authorName} senden bahsetti`,
          subtitle: `"${idea.title}": ${c.body.slice(0, 72)}`,
          at: c.created_at || c.createdAt || '',
          idea,
          projectId: idea.project_id || idea.projectId,
        });
      }
    }
  }

  for (const log of (state.workspaceLogs || []).slice(0, 30)) {
    const summary = log.summary || '';
    if (textMentionsUser(summary, user)) {
      items.push({
        id: `mention_log_${log.id}`,
        kind: 'mention',
        badge: '@Bahsetme',
        badgeClass: 'badge-violet',
        title: `${log.actor_name || log.actorName} bildirim`,
        subtitle: summary,
        at: log.created_at || log.createdAt || '',
        projectId: log.project_id || log.projectId || null,
      });
    }
  }

  const lastSeen = getLastSeenAt();
  return items
    .map((item) => ({
      ...item,
      unread: item.urgent || !lastSeen || (item.at && item.at > lastSeen),
    }))
    .slice(0, 20);
}

export function createNotificationController(rootEl, { state, actions, sidepeek, toast, onBadgeChange }) {
  let isOpen = false;

  function close() {
    isOpen = false;
    rootEl.innerHTML = '';
  }

  function open() {
    if (isOpen) {
      close();
      return;
    }
    isOpen = true;
    const items = buildNotifications(state);

    rootEl.innerHTML = `
      <div class="notif-backdrop" id="notif-backdrop">
        <div class="notif-popover" role="dialog" aria-label="Bildirim Merkezi">
          <div class="notif-head">
            <strong>Bildirim Merkezi (${items.length})</strong>
            <div class="toolbar-group">
              <button type="button" class="btn btn-ghost btn-sm" id="btn-notif-seen">Okundu</button>
              <button type="button" class="btn btn-ghost btn-sm" id="btn-notif-close">✕</button>
            </div>
          </div>
          <div class="notif-body">
            ${
              items.length === 0
                ? `<div class="empty-state" style="padding:24px; border:none;">
                    Harika! Geciken göreviniz veya okunmamış <code>@bahsetme</code> bildiriminiz yok.
                  </div>`
                : items
                    .map(
                      (item, idx) => `
                        <button type="button" class="notif-item ${item.unread ? 'is-unread' : ''}" data-notif-idx="${idx}">
                          <div class="toolbar-group" style="justify-content:space-between; width:100%;">
                            <span class="badge ${item.badgeClass}">${escapeHtml(item.badge)}</span>
                            <span style="font-size:11px; color:var(--text-subtle);">${escapeHtml(
                              item.at ? formatDateTime(item.at) : ''
                            )}</span>
                          </div>
                          <div class="notif-title">${escapeHtml(item.title)}</div>
                          <div class="notif-sub">${escapeHtml(item.subtitle)}</div>
                        </button>
                      `
                    )
                    .join('')
            }
          </div>
        </div>
      </div>
    `;

    rootEl.querySelector('#notif-backdrop').addEventListener('click', (evt) => {
      if (evt.target.id === 'notif-backdrop') close();
    });
    rootEl.querySelector('#btn-notif-close').addEventListener('click', close);
    rootEl.querySelector('#btn-notif-seen').addEventListener('click', () => {
      markAllNotificationsSeen();
      close();
      onBadgeChange?.();
      toast('Bildirimler okundu olarak işaretlendi.', 'info');
    });

    rootEl.querySelectorAll('[data-notif-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = items[Number(btn.dataset.notifIdx)];
        close();
        if (!picked) return;
        if (picked.task) {
          sidepeek.openTask(picked.task, { state, actions, toast });
        } else if (picked.idea) {
          sidepeek.openIdea(picked.idea, { state, actions, toast });
        } else if (picked.projectId) {
          actions.openProject(picked.projectId, 'ideas');
        }
      });
    });
  }

  return { open, close };
}
