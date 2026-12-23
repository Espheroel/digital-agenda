import { api } from '../api.js';
import {
  TASK_PRIORITY_META,
  TASK_STATUS_META,
  escapeHtml,
  formatDateOnly,
  getDueClass,
  renderBadge,
  renderNameWithRole,
  resolveMemberRole,
  todayIsoDate,
} from '../utils.js';

function groupTasksByTimeline(tasks) {
  const today = todayIsoDate();
  const weekAheadDate = new Date();
  weekAheadDate.setDate(weekAheadDate.getDate() + 7);
  const weekAhead = `${weekAheadDate.getFullYear()}-${String(weekAheadDate.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(weekAheadDate.getDate()).padStart(2, '0')}`;

  const groups = [
    { key: 'overdue', title: 'Geciken Görevler', badge: 'badge-red', items: [] },
    { key: 'today', title: 'Bugün Teslim', badge: 'badge-amber', items: [] },
    { key: 'week', title: 'Bu Hafta (7 Gün)', badge: 'badge-blue', items: [] },
    { key: 'upcoming', title: 'İlerleyen Tarihler', badge: 'badge-violet', items: [] },
    { key: 'nodate', title: 'Teslim Tarihi Belirtilmemiş', badge: 'badge-slate', items: [] },
    { key: 'done', title: 'Tamamlananlar', badge: 'badge-green', items: [] },
  ];

  const byKey = Object.fromEntries(groups.map((g) => [g.key, g]));
  for (const t of tasks) {
    const due = t.due_date || t.dueDate;
    if (t.status === 'done') byKey.done.items.push(t);
    else if (!due) byKey.nodate.items.push(t);
    else if (due < today) byKey.overdue.items.push(t);
    else if (due === today) byKey.today.items.push(t);
    else if (due <= weekAhead) byKey.week.items.push(t);
    else byKey.upcoming.items.push(t);
  }
  return groups.filter((g) => g.items.length > 0);
}

function buildCalendarCells(yearMonth) {
  const [yStr, mStr] = yearMonth.split('-');
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1;
  const firstDay = new Date(year, monthIdx, 1);
  // Monday = 0 ... Sunday = 6
  const startOffset = (firstDay.getDay() + 6) % 7;
  const startDate = new Date(year, monthIdx, 1 - startOffset);

  const cells = [];
  for (let i = 0; i < 42; i += 1) {
    const d = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
    cells.push({
      iso,
      day: d.getDate(),
      inMonth: d.getMonth() === monthIdx,
    });
  }
  const monthTitle = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric' }).format(
    firstDay
  );
  return { cells, monthTitle };
}

function shiftYearMonth(yearMonth, delta) {
  const [y, m] = yearMonth.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function renderCalendarView(tasks, yearMonth, today) {
  const { cells, monthTitle } = buildCalendarCells(yearMonth);
  const byDate = new Map();
  let undatedCount = 0;
  for (const t of tasks) {
    const due = t.due_date || t.dueDate;
    if (!due) {
      undatedCount += 1;
      continue;
    }
    if (!byDate.has(due)) byDate.set(due, []);
    byDate.get(due).push(t);
  }
  const weekdays = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

  return `
    <div class="calendar-card">
      <div class="calendar-header">
        <div class="toolbar-group">
          <button type="button" class="btn btn-secondary btn-sm" id="cal-prev">←</button>
          <button type="button" class="btn btn-secondary btn-sm" id="cal-today">Bugün</button>
          <button type="button" class="btn btn-secondary btn-sm" id="cal-next">→</button>
        </div>
        <h3>${escapeHtml(monthTitle)}</h3>
        <span style="font-size:12px; color:var(--text-subtle);">
          ${undatedCount > 0 ? `${undatedCount} tarihsiz görev` : 'Tüm görevler tarihli'}
        </span>
      </div>
      <div class="calendar-weekdays">
        ${weekdays.map((w) => `<div class="calendar-weekday">${w}</div>`).join('')}
      </div>
      <div class="calendar-grid">
        ${cells
          .map((cell) => {
            const dayTasks = byDate.get(cell.iso) || [];
            return `
              <div class="calendar-day ${cell.inMonth ? '' : 'is-other-month'} ${
                cell.iso === today ? 'is-today' : ''
              }">
                <span class="calendar-day-num">${cell.day}</span>
                ${dayTasks
                  .slice(0, 4)
                  .map(
                    (t) => `
                      <button type="button" class="calendar-chip prio-${escapeHtml(
                        t.priority || 'ORTA'
                      )} ${t.status === 'done' ? 'is-done' : ''}" data-open-task="${escapeHtml(
                        t.id
                      )}" title="${escapeHtml(t.title)}">
                        ${escapeHtml(t.title)}
                      </button>
                    `
                  )
                  .join('')}
                ${
                  dayTasks.length > 4
                    ? `<span style="font-size:10px; color:var(--text-subtle);">+${
                        dayTasks.length - 4
                      } daha</span>`
                    : ''
                }
              </div>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
}

export function renderAgendaView(container, { state, actions, openModal, sidepeek, toast }) {
  const allTasks = state.agendaTasks || [];
  const today = todayIsoDate();
  if (!state.agendaCalendarMonth) {
    state.agendaCalendarMonth = today.slice(0, 7);
  }
  const myId = state.user?.id || '';
  const myName = String(state.user?.name || '').toLowerCase();

  const isMine = (t) =>
    (myId && (t.assignee_id === myId || t.assigneeId === myId)) ||
    (myName && String(t.assignee || t.assigneeName || '').toLowerCase() === myName);
  const isTodayOrOverdue = (t) => {
    if (t.status === 'done') return false;
    const due = t.due_date || t.dueDate;
    return Boolean(due && due <= today);
  };
  const isOpen = (t) => t.status !== 'done';

  const counts = {
    all: allTasks.length,
    mine: allTasks.filter((t) => isMine(t) && isOpen(t)).length,
    today: allTasks.filter(isTodayOrOverdue).length,
    open: allTasks.filter(isOpen).length,
  };

  let visibleTasks = allTasks;
  if (state.agendaFocusMode === 'mine') visibleTasks = allTasks.filter((t) => isMine(t) && isOpen(t));
  else if (state.agendaFocusMode === 'today') visibleTasks = allTasks.filter(isTodayOrOverdue);
  else if (state.agendaFocusMode === 'open') visibleTasks = allTasks.filter(isOpen);

  const groups = groupTasksByTimeline(visibleTasks);

  container.innerHTML = `
    <div class="focus-pills" role="tablist" aria-label="Hızlı Odak Filtreleri">
      <button type="button" class="focus-pill ${state.agendaFocusMode === 'all' ? 'active' : ''}" data-focus-mode="all">
        Tümü <span class="pill-count">${counts.all}</span>
      </button>
      <button type="button" class="focus-pill ${state.agendaFocusMode === 'mine' ? 'active' : ''}" data-focus-mode="mine">
        Bana Atananlar <span class="pill-count">${counts.mine}</span>
      </button>
      <button type="button" class="focus-pill ${state.agendaFocusMode === 'today' ? 'active' : ''}" data-focus-mode="today">
        Bugün &amp; Geciken <span class="pill-count">${counts.today}</span>
      </button>
      <button type="button" class="focus-pill ${state.agendaFocusMode === 'open' ? 'active' : ''}" data-focus-mode="open">
        Sadece Açıklar <span class="pill-count">${counts.open}</span>
      </button>
    </div>

    <div class="toolbar">
      <div class="toolbar-group">
        <select id="ag-project" class="select" style="width:190px;">
          <option value="">Tüm Projeler</option>
          ${state.projects
            .map(
              (p) =>
                `<option value="${escapeHtml(p.id)}" ${
                  state.agendaFilterProject === p.id ? 'selected' : ''
                }>${escapeHtml(p.name)}</option>`
            )
            .join('')}
        </select>
        <select id="ag-assignee" class="select" style="width:170px;">
          <option value="">Tüm Ekip Üyeleri</option>
          ${state.team
            .map(
              (u) =>
                `<option value="${escapeHtml(u.id)}" ${
                  state.agendaFilterAssignee === u.id ? 'selected' : ''
                }>${escapeHtml(u.name)}</option>`
            )
            .join('')}
        </select>
        <select id="ag-status" class="select" style="width:160px;">
          <option value="">Tüm Durumlar</option>
          ${Object.entries(TASK_STATUS_META)
            .map(
              ([k, m]) =>
                `<option value="${k}" ${state.agendaFilterStatus === k ? 'selected' : ''}>${escapeHtml(
                  m.label
                )}</option>`
            )
            .join('')}
        </select>
      </div>
      <div class="toolbar-group">
        <div class="view-switch" role="tablist" aria-label="Ajanda Görünümü">
          <button type="button" class="view-switch-btn ${
            state.agendaViewMode !== 'calendar' ? 'active' : ''
          }" data-agenda-view="list">Liste</button>
          <button type="button" class="view-switch-btn ${
            state.agendaViewMode === 'calendar' ? 'active' : ''
          }" data-agenda-view="calendar">Takvim</button>
        </div>
        <button type="button" class="btn btn-primary" id="btn-agenda-new-task" ${
          state.projects.length === 0 ? 'disabled' : ''
        }>+ Ajanda Görevi</button>
      </div>
    </div>

    ${
      state.agendaLoading
        ? `
          <div class="skeleton-list">
            <div class="skeleton skeleton-row"></div>
            <div class="skeleton skeleton-row"></div>
            <div class="skeleton skeleton-row"></div>
            <div class="skeleton skeleton-row"></div>
          </div>
        `
        : state.agendaViewMode === 'calendar'
          ? renderCalendarView(visibleTasks, state.agendaCalendarMonth, today)
        : groups.length === 0
          ? `<div class="empty-state">Filtrelere uygun görev bulunamadı.</div>`
        : groups
            .map(
              (g) => `
                <section class="agenda-group">
                  <div class="agenda-group-head">
                    <span>${escapeHtml(g.title)}</span>
                    <span class="badge ${g.badge}">${g.items.length}</span>
                  </div>
                  <div class="agenda-list">
                    ${g.items
                      .map((t) => {
                        const due = t.due_date || t.dueDate;
                        const assignee = t.assignee || t.assigneeName || 'Atanmamış';
                        return `
                          <div class="agenda-row agenda-row-clickable" data-open-task="${escapeHtml(t.id)}">
                            <div class="agenda-row-main">
                              <input type="checkbox" ${t.status === 'done' ? 'checked' : ''} data-toggle-task="${escapeHtml(
                                t.id
                              )}" style="width:16px; height:16px; cursor:pointer;" />
                              <div style="min-width:0;">
                                <strong style="${
                                  t.status === 'done'
                                    ? 'text-decoration:line-through; color:var(--text-subtle);'
                                    : ''
                                }">${escapeHtml(t.title)}</strong>
                                <small>
                                  <a href="#" data-jump-project="${escapeHtml(t.project_id || t.projectId)}">${escapeHtml(
                                    t.project_name || t.projectName || 'Proje'
                                  )}</a>
                                  · ${
                                    assignee === 'Atanmamış'
                                      ? 'Atanmamış'
                                      : renderNameWithRole(
                                          assignee,
                                          resolveMemberRole(state.team, {
                                            userId: t.assignee_id || t.assigneeId,
                                            name: assignee,
                                          }),
                                          { compact: true, strong: false }
                                        )
                                  }
                                </small>
                              </div>
                            </div>
                            <div class="toolbar-group">
                              ${renderBadge(TASK_PRIORITY_META, t.priority)}
                              <span class="mono ${getDueClass(due, t.status)}" style="font-size:12px;">
                                ${escapeHtml(formatDateOnly(due))}
                              </span>
                              <select class="select" style="width:140px; padding:4px 8px; font-size:12px;" data-agenda-status="${escapeHtml(
                                t.id
                              )}">
                                ${Object.entries(TASK_STATUS_META)
                                  .map(
                                    ([k, m]) =>
                                      `<option value="${k}" ${t.status === k ? 'selected' : ''}>${escapeHtml(
                                        m.label
                                      )}</option>`
                                  )
                                  .join('')}
                              </select>
                            </div>
                          </div>
                        `;
                      })
                      .join('')}
                  </div>
                </section>
              `
            )
            .join('')
    }
  `;

  container.querySelectorAll('[data-focus-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.agendaFocusMode = btn.dataset.focusMode;
      renderAgendaView(container, { state, actions, openModal, sidepeek, toast });
    });
  });

  container.querySelectorAll('[data-agenda-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.agendaViewMode = btn.dataset.agendaView;
      renderAgendaView(container, { state, actions, openModal, sidepeek, toast });
    });
  });

  container.querySelector('#cal-prev')?.addEventListener('click', () => {
    state.agendaCalendarMonth = shiftYearMonth(state.agendaCalendarMonth, -1);
    renderAgendaView(container, { state, actions, openModal, sidepeek, toast });
  });
  container.querySelector('#cal-next')?.addEventListener('click', () => {
    state.agendaCalendarMonth = shiftYearMonth(state.agendaCalendarMonth, 1);
    renderAgendaView(container, { state, actions, openModal, sidepeek, toast });
  });
  container.querySelector('#cal-today')?.addEventListener('click', () => {
    state.agendaCalendarMonth = today.slice(0, 7);
    renderAgendaView(container, { state, actions, openModal, sidepeek, toast });
  });

  container.querySelectorAll('[data-open-task]').forEach((row) => {
    row.addEventListener('click', (evt) => {
      if (evt.target.closest('input, select, a, button')) return;
      const target = allTasks.find((t) => t.id === row.dataset.openTask);
      if (target && sidepeek) sidepeek.openTask(target, { state, actions, toast });
    });
  });

  container.querySelector('#ag-project').addEventListener('change', (e) => {
    state.agendaFilterProject = e.target.value;
    actions.loadAgenda();
  });
  container.querySelector('#ag-assignee').addEventListener('change', (e) => {
    state.agendaFilterAssignee = e.target.value;
    actions.loadAgenda();
  });
  container.querySelector('#ag-status').addEventListener('change', (e) => {
    state.agendaFilterStatus = e.target.value;
    actions.loadAgenda();
  });

  container.querySelectorAll('[data-jump-project]').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      actions.openProject(link.dataset.jumpProject, 'tasks');
    });
  });

  container.querySelectorAll('[data-toggle-task]').forEach((chk) => {
    chk.addEventListener('change', async () => {
      try {
        await api.updateTask(chk.dataset.toggleTask, {
          status: chk.checked ? 'done' : 'todo',
        });
        actions.loadAgenda();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('[data-agenda-status]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      try {
        await api.updateTask(sel.dataset.agendaStatus, { status: sel.value });
        actions.loadAgenda();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  const newBtn = container.querySelector('#btn-agenda-new-task');
  if (newBtn) {
    newBtn.addEventListener('click', () => {
      openModal({
        title: 'Ajandaya Yeni Görev Ekle',
        bodyHtml: `
          <form id="modal-agenda-task">
            <div class="field">
              <label for="at-project">Proje *</label>
              <select id="at-project" class="select" required>
                ${state.projects
                  .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="field">
              <label for="at-title">Görev Başlığı *</label>
              <input id="at-title" class="input" required placeholder="Örn: Haftalık ekip toplantısı gündemi" />
            </div>
            <div class="form-grid-2">
              <div class="field">
                <label for="at-assignee">Sorumlu</label>
                <select id="at-assignee" class="select">
                  <option value="">Atanmamış</option>
                  ${state.team
                    .map(
                      (u) =>
                        `<option value="${escapeHtml(u.id)}" data-name="${escapeHtml(u.name)}">${escapeHtml(
                          u.name
                        )}</option>`
                    )
                    .join('')}
                </select>
              </div>
              <div class="field">
                <label for="at-due">Son Teslim Tarihi</label>
                <input id="at-due" class="input" type="date" />
              </div>
            </div>
            <div class="form-grid-2">
              <div class="field">
                <label for="at-status">Durum</label>
                <select id="at-status" class="select">
                  ${Object.entries(TASK_STATUS_META)
                    .map(([k, m]) => `<option value="${k}">${escapeHtml(m.label)}</option>`)
                    .join('')}
                </select>
              </div>
              <div class="field">
                <label for="at-priority">Öncelik</label>
                <select id="at-priority" class="select">
                  ${Object.entries(TASK_PRIORITY_META)
                    .map(
                      ([k, m]) =>
                        `<option value="${k}" ${k === 'ORTA' ? 'selected' : ''}>${escapeHtml(m.label)}</option>`
                    )
                    .join('')}
                </select>
              </div>
            </div>
            <div class="modal-foot">
              <button type="button" class="btn btn-secondary" data-modal-close>İptal</button>
              <button type="submit" class="btn btn-primary">Kaydet</button>
            </div>
          </form>
        `,
        onBind(modalEl, close) {
          const form = modalEl.querySelector('#modal-agenda-task');
          form.addEventListener('submit', async (evt) => {
            evt.preventDefault();
            const btn = form.querySelector('button[type="submit"]');
            btn.disabled = true;
            try {
              const assigneeSelect = form.querySelector('#at-assignee');
              const selectedOpt = assigneeSelect.options[assigneeSelect.selectedIndex];
              await api.createTask(form.querySelector('#at-project').value, {
                title: form.querySelector('#at-title').value.trim(),
                assigneeId: assigneeSelect.value || null,
                assignee: selectedOpt?.dataset?.name || '',
                dueDate: form.querySelector('#at-due').value || null,
                status: form.querySelector('#at-status').value,
                priority: form.querySelector('#at-priority').value,
              });
              close();
              toast('Ajanda görevi eklendi.', 'success');
              actions.loadAgenda();
            } catch (err) {
              btn.disabled = false;
              toast(err.message, 'error');
            }
          });
        },
      });
    });
  }
}
