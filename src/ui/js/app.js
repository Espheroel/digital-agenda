import { api } from './api.js';
import { createCommandPaletteController } from './commandPalette.js';
import { icon } from './icons.js';
import { buildNotifications, createNotificationController } from './notifications.js';
import { createRealtimeClient } from './realtime.js';
import { createSidepeekController } from './sidepeek.js';
import { state } from './state.js';
import { escapeHtml, getInitials, renderRolePill } from './utils.js';
import { renderActivityView } from './views/activityView.js';
import { renderAgendaView } from './views/agendaView.js';
import { renderAuthView } from './views/authView.js';
import { renderProjectDetailView } from './views/projectDetailView.js';
import { renderProjectsView } from './views/projectsView.js';
import { renderStickyNotesView } from './views/stickyNotesView.js';

const appRoot = document.getElementById('app');
const toastRoot = document.getElementById('toast-container');
const modalRoot = document.getElementById('modal-root');
const sidepeekRoot = document.getElementById('sidepeek-root');
const cmdkRoot = document.getElementById('cmdk-root');
const notifRoot = document.getElementById('notif-root');

const sidepeek = createSidepeekController(sidepeekRoot);
let deferredPwaPrompt = null;

window.addEventListener('beforeinstallprompt', (evt) => {
  evt.preventDefault();
  deferredPwaPrompt = evt;
  if (state.user) safeRenderShell();
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  state.theme = next;
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem('ajanda_theme', next);
  } catch {
    // ignore storage errors
  }
}

function initTheme() {
  try {
    const saved = localStorage.getItem('ajanda_theme');
    if (saved === 'dark' || saved === 'light') {
      applyTheme(saved);
      return;
    }
  } catch {
    // ignore
  }
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(prefersDark ? 'dark' : 'light');
}

function toggleTheme() {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
  if (state.user) renderShell();
}

initTheme();

let deferredRenderPending = false;
let shouldAnimateNextRender = true;

function hasChanged(prev, next) {
  try {
    return JSON.stringify(prev) !== JSON.stringify(next);
  } catch {
    return true;
  }
}

function updateRealtimeIndicators() {
  const dotEl = appRoot.querySelector('#sidebar-rt-dot');
  const sideTextEl = appRoot.querySelector('#sidebar-rt-text');
  const topBadgeEl = appRoot.querySelector('#topbar-rt-badge');
  if (!dotEl && !topBadgeEl) return;

  const dotClass =
    state.sseStatus === 'connected'
      ? 'dot-green'
      : state.sseStatus === 'reconnecting'
        ? 'dot-amber'
        : 'dot-red';
  const label =
    state.sseStatus === 'connected'
      ? state.config?.dbProvider === 'supabase'
        ? 'Realtime (WS)'
        : 'Canlı bağlı'
      : state.sseStatus === 'reconnecting'
        ? 'Polling fallback'
        : 'Çevrimdışı';

  if (dotEl) dotEl.className = `dot ${dotClass}`;
  if (sideTextEl) sideTextEl.textContent = label;
  if (topBadgeEl) {
    topBadgeEl.className = `badge ${state.sseStatus === 'connected' ? 'badge-green' : 'badge-amber'}`;
    topBadgeEl.textContent = label;
  }
}

function hasActiveFormFocus() {
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName;
  if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return false;
  return Boolean(
    appRoot.contains(active) ||
      modalRoot.contains(active) ||
      sidepeekRoot.contains(active) ||
      cmdkRoot.contains(active)
  );
}

function safeRenderShell({ force = false, animate = false } = {}) {
  if (!force && hasActiveFormFocus()) {
    deferredRenderPending = true;
    return;
  }
  deferredRenderPending = false;
  shouldAnimateNextRender = animate;
  renderShell();
}

document.addEventListener('focusout', () => {
  if (!deferredRenderPending) return;
  setTimeout(() => {
    if (deferredRenderPending && !hasActiveFormFocus() && state.user) {
      deferredRenderPending = false;
      renderShell();
    }
  }, 50);
});

function toast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  const iconName = type === 'success' ? 'check' : type === 'error' ? 'alert' : 'info';
  el.innerHTML = `${icon(iconName, 16)}<span>${escapeHtml(message)}</span>`;
  toastRoot.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 4000);
}

function openModal({ title, bodyHtml, onBind }) {
  const close = () => {
    modalRoot.innerHTML = '';
  };
  modalRoot.innerHTML = `
    <div class="modal-backdrop" id="active-modal-backdrop">
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-head">
          <h3>${escapeHtml(title)}</h3>
          <button type="button" class="btn btn-ghost btn-sm" data-modal-close>✕</button>
        </div>
        <div>${bodyHtml}</div>
      </div>
    </div>
  `;
  modalRoot.querySelectorAll('[data-modal-close]').forEach((el) => {
    el.addEventListener('click', close);
  });
  const backdrop = modalRoot.querySelector('#active-modal-backdrop');
  backdrop.addEventListener('click', (evt) => {
    if (evt.target === backdrop) close();
  });
  onBind?.(modalRoot.querySelector('.modal'), close);
}

function pageHeaderMeta() {
  if (state.route === 'projects') {
    return {
      title: 'Projeler',
      subtitle: 'Ekip projelerini yönetin, Drive klasör ID’lerini bağlayın ve ilerlemeyi takip edin.',
    };
  }
  if (state.route === 'project-detail') {
    return {
      title: state.currentProject?.name || 'Proje Detayı',
      subtitle: 'Fikirler, Görevler, Drive Dosyaları ve Son İşlemler (activity_logs).',
    };
  }
  if (state.route === 'agenda') {
    return {
      title: 'Görev & Ajanda',
      subtitle: 'Tüm projelerdeki teslim tarihleri ve ekip sorumlulukları.',
    };
  }
  if (state.route === 'notes') {
    return {
      title: 'Fikir Panosu',
      subtitle: 'Aklınıza gelen fikirleri renkli yapışkan notlarla anında ekleyin, sabitleyin ve paylaşın.',
    };
  }
  return {
    title: 'Aktivite Kayıtları & Drive Kota',
    subtitle: 'activity_logs denetim günlüğü ve backend Drive servis telemetrisi.',
  };
}

function renderShell() {
  const meta = pageHeaderMeta();
  const sseDot =
    state.sseStatus === 'connected'
      ? 'dot-green'
      : state.sseStatus === 'reconnecting'
        ? 'dot-amber'
        : 'dot-red';
  const unreadNotifCount = buildNotifications(state).filter((n) => n.unread).length;
  const realtimeLabel =
    state.sseStatus === 'connected'
      ? state.config?.dbProvider === 'supabase'
        ? 'Realtime (WS)'
        : 'Canlı bağlı'
      : state.sseStatus === 'reconnecting'
        ? 'Polling fallback'
        : 'Çevrimdışı';

  const driveModeText = state.driveStatus
    ? state.driveStatus.mode === 'live'
      ? 'Drive v3 (Canlı)'
      : state.driveStatus.mode === 'mock_fallback'
        ? 'Drive (Mock Fallback)'
        : 'Drive (Mock)'
    : 'Drive yükleniyor…';

  appRoot.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar">
        <div class="sidebar-brand">
          <div class="brand-mark">DA</div>
          <span>Dijital Ajanda</span>
        </div>

        <nav class="sidebar-nav">
          <button type="button" class="nav-item ${
            state.route === 'projects' || state.route === 'project-detail' ? 'active' : ''
          }" data-nav="projects">${icon('folder', 16)}<span>Projeler</span></button>
          <button type="button" class="nav-item ${state.route === 'agenda' ? 'active' : ''}" data-nav="agenda">${icon(
            'calendar',
            16
          )}<span>Görev / Ajanda</span></button>
          <button type="button" class="nav-item ${state.route === 'notes' ? 'active' : ''}" data-nav="notes">${icon(
            'lightbulb',
            16
          )}<span>Fikir Panosu</span></button>
          <button type="button" class="nav-item ${state.route === 'activity' ? 'active' : ''}" data-nav="activity">${icon(
            'activity',
            16
          )}<span>Aktivite &amp; Drive Kota</span></button>

          <div class="sidebar-section-title">Ekip (${state.team.length})</div>
          <div style="padding:0 4px; display:flex; flex-direction:column; gap:3px;">
            ${state.team
              .slice(0, 10)
              .map(
                (member) => `
                  <button type="button" class="sidebar-member-btn" data-member-id="${escapeHtml(
                    member.id
                  )}" title="Rolü düzenle veya görevlerini gör">
                    <span class="avatar avatar-sm" style="background:${escapeHtml(
                      member.avatarColor
                    )}">${escapeHtml(getInitials(member.name))}</span>
                    <div class="sidebar-member-info">
                      <div class="sidebar-member-line">
                        ${renderRolePill(member.role, { compact: true })}
                      </div>
                      <span class="sidebar-member-name">${escapeHtml(member.name)}</span>
                    </div>
                  </button>
                `
              )
              .join('')}
          </div>
        </nav>

        ${
          deferredPwaPrompt
            ? `<button type="button" class="pwa-install-btn" id="btn-pwa-install">${icon(
                'download',
                14
              )} Uygulamayı Kur (PWA)</button>`
            : ''
        }

        <div class="sidebar-status">
          <div class="status-row">
            <span><span id="sidebar-rt-dot" class="dot ${sseDot}"></span><span id="sidebar-rt-text">${realtimeLabel}</span></span>
          </div>
          <div class="status-row">
            <span style="color:#cbd5e1;">${escapeHtml(driveModeText)}</span>
            ${
              state.driveStatus
                ? `<span class="mono" style="color:#94a3b8;">${state.driveStatus.quota.usedInLastMinute}/${state.driveStatus.quota.limitPerMinute}</span>`
                : ''
            }
          </div>
        </div>

        <div class="sidebar-user">
          <span class="avatar" style="background:${escapeHtml(state.user.avatarColor)}">${escapeHtml(
            getInitials(state.user.name)
          )}</span>
          <div class="sidebar-user-meta" style="cursor:pointer;" data-member-id="${escapeHtml(
            state.user.id
          )}" title="Rolünü ve profilini düzenle">
            <div style="margin-bottom:2px;">${renderRolePill(state.user.role, { compact: true })}</div>
            <strong>${escapeHtml(state.user.name)}</strong>
          </div>
          <button type="button" class="btn-icon-dark" id="btn-logout" title="Çıkış Yap">${icon(
            'logout',
            15
          )}</button>
        </div>
      </aside>

      <div class="main-area">
        <header class="topbar">
          <div class="topbar-title">
            <h1>${escapeHtml(meta.title)}</h1>
            <p>${escapeHtml(meta.subtitle)}</p>
          </div>
          <div class="topbar-actions">
            <button type="button" class="cmdk-trigger" id="btn-open-cmdk" title="Hızlı Komut Paleti (Ctrl+K)">
              ${icon('search', 14)}
              <span>Hızlı Ara…</span>
              <span class="kbd">Ctrl+K</span>
            </button>
            <button type="button" class="notif-btn" id="btn-open-notifs" title="Bildirim Merkezi">
              ${icon('bell', 16)}
              ${unreadNotifCount > 0 ? `<span class="notif-badge">${unreadNotifCount}</span>` : ''}
            </button>
            <button type="button" class="theme-toggle-btn" id="btn-toggle-theme" title="${
              state.theme === 'dark' ? 'Aydınlık Tema' : 'Karanlık Tema'
            }">
              ${state.theme === 'dark' ? icon('sun', 16) : icon('moon', 16)}
            </button>
            <span id="topbar-rt-badge" class="badge ${state.sseStatus === 'connected' ? 'badge-green' : 'badge-amber'}">
              ${realtimeLabel}
            </span>
          </div>
        </header>
        <main class="page-content ${shouldAnimateNextRender ? 'animate-enter' : ''}" id="page-content"></main>
      </div>

      <nav class="mobile-bottom-nav" aria-label="Mobil Gezinme">
        <button type="button" class="mobile-nav-btn ${
          state.route === 'projects' || state.route === 'project-detail' ? 'active' : ''
        }" data-nav="projects">
          ${icon('folder', 18)}
          <span>Projeler</span>
        </button>
        <button type="button" class="mobile-nav-btn ${state.route === 'agenda' ? 'active' : ''}" data-nav="agenda">
          ${icon('calendar', 18)}
          <span>Ajanda</span>
        </button>
        <button type="button" class="mobile-nav-btn ${state.route === 'notes' ? 'active' : ''}" data-nav="notes">
          ${icon('lightbulb', 18)}
          <span>Fikirler</span>
        </button>
        <button type="button" class="mobile-nav-btn" id="btn-mobile-cmdk">
          ${icon('search', 18)}
          <span>Hızlı Ara</span>
        </button>
      </nav>
    </div>
  `;

  appRoot.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.navigate(btn.dataset.nav);
    });
  });

  appRoot.querySelectorAll('[data-member-id]').forEach((el) => {
    el.addEventListener('click', () => {
      const target =
        state.team.find((m) => m.id === el.dataset.memberId) ||
        (state.user?.id === el.dataset.memberId ? state.user : null);
      if (!target) return;
      const openTaskCount = (state.agendaTasks || []).filter(
        (t) =>
          t.status !== 'done' &&
          (t.assigneeId === target.id || t.assignee_id === target.id)
      ).length;
      const presetColors = ['#2563eb', '#6366f1', '#0d9488', '#059669', '#7c3aed', '#d97706', '#dc2626', '#db2777'];
      openModal({
        title: 'Ekip Üyesi & Rol Düzenle',
        bodyHtml: `
          <form id="modal-member-form">
            <div style="display:flex; align-items:center; gap:12px; margin-bottom:16px; padding:12px; border-radius:10px; background:var(--surface-muted); border:1px solid var(--border);">
              <span class="avatar" style="width:42px; height:42px; font-size:15px; background:${escapeHtml(
                target.avatarColor
              )}">${escapeHtml(getInitials(target.name))}</span>
              <div>
                <div style="margin-bottom:3px;">${renderRolePill(target.role)}</div>
                <strong style="font-size:15px;">${escapeHtml(target.name)}</strong>
                <div style="font-size:12px; color:var(--text-subtle);">${escapeHtml(
                  target.email
                )} · ${openTaskCount} açık görev</div>
              </div>
            </div>
            <div class="field">
              <label for="mb-role">Rol / Ünvan *</label>
              <input id="mb-role" class="input" required maxlength="48" value="${escapeHtml(
                target.role
              )}" placeholder="Örn: Proje Lideri, Backend Dev, Tasarımcı" />
            </div>
            <div class="field">
              <label>Avatar Rengi</label>
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                ${presetColors
                  .map(
                    (hex) => `
                      <label style="cursor:pointer;">
                        <input type="radio" name="avatarColor" value="${hex}" ${
                          target.avatarColor === hex ? 'checked' : ''
                        } style="display:none;" />
                        <span class="color-dot ${
                          target.avatarColor === hex ? 'active' : ''
                        }" data-avatar-pick="${hex}" style="display:inline-block; background:${hex};"></span>
                      </label>
                    `
                  )
                  .join('')}
              </div>
            </div>
            <div class="modal-foot" style="justify-content:space-between;">
              <button type="button" class="btn btn-secondary btn-sm" id="btn-member-tasks">Görevlerini Gör (${openTaskCount})</button>
              <div class="toolbar-group">
                <button type="button" class="btn btn-secondary" data-modal-close>İptal</button>
                <button type="submit" class="btn btn-primary">Kaydet</button>
              </div>
            </div>
          </form>
        `,
        onBind(modalEl, close) {
          let chosenColor = target.avatarColor || '#2563eb';
          modalEl.querySelectorAll('[data-avatar-pick]').forEach((dot) => {
            dot.addEventListener('click', () => {
              chosenColor = dot.dataset.avatarPick;
              modalEl.querySelectorAll('[data-avatar-pick]').forEach((d) => {
                d.classList.toggle('active', d.dataset.avatarPick === chosenColor);
              });
            });
          });

          modalEl.querySelector('#btn-member-tasks')?.addEventListener('click', () => {
            close();
            state.agendaFocusMode = 'all';
            state.agendaFilterAssignee = target.id;
            actions.navigate('agenda');
          });

          const form = modalEl.querySelector('#modal-member-form');
          form.addEventListener('submit', async (evt) => {
            evt.preventDefault();
            const submitBtn = form.querySelector('button[type="submit"]');
            submitBtn.disabled = true;
            try {
              const { member } = await api.updateTeamMember(target.id, {
                role: form.querySelector('#mb-role').value.trim(),
                avatarColor: chosenColor,
              });
              if (state.user?.id === member.id) state.user = member;
              await actions.loadTeam();
              close();
              toast(`${member.name} rolü "${member.role}" olarak güncellendi.`, 'success');
              safeRenderShell({ force: true });
            } catch (err) {
              submitBtn.disabled = false;
              toast(err.message, 'error');
            }
          });
        },
      });
    });
  });

  appRoot.querySelector('#btn-open-cmdk')?.addEventListener('click', () => {
    cmdk.open();
  });

  appRoot.querySelector('#btn-mobile-cmdk')?.addEventListener('click', () => {
    cmdk.open();
  });

  appRoot.querySelector('#btn-open-notifs')?.addEventListener('click', () => {
    notifs.open();
  });

  appRoot.querySelector('#btn-pwa-install')?.addEventListener('click', async () => {
    if (!deferredPwaPrompt) return;
    deferredPwaPrompt.prompt();
    await deferredPwaPrompt.userChoice.catch(() => {});
    deferredPwaPrompt = null;
    safeRenderShell();
  });

  appRoot.querySelector('#btn-toggle-theme')?.addEventListener('click', () => {
    toggleTheme();
  });

  appRoot.querySelector('#btn-logout').addEventListener('click', async () => {
    realtime.disconnect();
    sidepeek.close();
    cmdk.close();
    notifs.close();
    await api.logout().catch(() => {});
    state.user = null;
    state.currentProject = null;
    state.selectedProjectId = null;
    renderAuth();
  });

  const content = appRoot.querySelector('#page-content');
  shouldAnimateNextRender = false;
  const viewCtx = { state, actions, openModal, sidepeek, toast };
  if (state.route === 'projects') renderProjectsView(content, viewCtx);
  else if (state.route === 'project-detail') renderProjectDetailView(content, viewCtx);
  else if (state.route === 'agenda') renderAgendaView(content, viewCtx);
  else if (state.route === 'notes') renderStickyNotesView(content, viewCtx);
  else renderActivityView(content, viewCtx);
}

const realtime = createRealtimeClient({
  onStatusChange(status) {
    state.sseStatus = status;
    if (state.user) updateRealtimeIndicators();
  },
  onPollFallback() {
    if (!state.user) return;
    if (state.route === 'project-detail' && state.selectedProjectId) {
      actions.loadIdeas(state.selectedProjectId, { silent: true });
      actions.loadProjectTasks(state.selectedProjectId, { silent: true });
      actions.loadProjectLogs(state.selectedProjectId, { silent: true });
    } else if (state.route === 'projects') {
      actions.loadProjects({ silent: true });
    } else if (state.route === 'agenda') {
      actions.loadAgenda({ silent: true });
    } else if (state.route === 'notes') {
      actions.loadStickyNotes({ silent: true });
    } else if (state.route === 'activity') {
      actions.loadWorkspaceLogs({ silent: true });
    }
  },
  onEvent(eventName, payload) {
    if (!state.user || eventName === 'connected') return;

    if (eventName.startsWith('project:')) {
      actions.loadProjects({ silent: true });
      if (state.route === 'project-detail' && payload.projectId === state.selectedProjectId) {
        if (eventName === 'project:deleted') {
          toast('Açık proje başka bir ekip üyesi tarafından silindi.', 'info');
          actions.navigate('projects');
        } else {
          api.getProject(state.selectedProjectId).then((res) => {
            state.currentProject = res.project;
            safeRenderShell();
          }).catch(() => {});
        }
      }
      return;
    }

    if (eventName.startsWith('idea:')) {
      if (state.route === 'project-detail' && payload.projectId === state.selectedProjectId) {
        actions.loadIdeas(state.selectedProjectId, { silent: true });
        actions.loadProjectLogs(state.selectedProjectId, { silent: true });
      }
      if (eventName === 'idea:created') {
        toast(`Yeni fikir eklendi: "${payload.idea?.title || ''}"`, 'info');
      }
      return;
    }

    if (eventName.startsWith('task:')) {
      if (state.route === 'project-detail' && payload.projectId === state.selectedProjectId) {
        actions.loadProjectTasks(state.selectedProjectId, { silent: true });
        actions.loadProjectLogs(state.selectedProjectId, { silent: true });
      }
      if (state.route === 'agenda') {
        actions.loadAgenda({ silent: true });
      }
      actions.loadProjects({ silent: true });
      return;
    }

    if (eventName.startsWith('note:')) {
      if (state.route === 'notes') {
        actions.loadStickyNotes({ silent: true });
      }
      if (eventName === 'note:created') {
        toast('Fikir panosuna yeni yapışkan not eklendi.', 'info');
      }
      return;
    }

    if (eventName.startsWith('drive:')) {
      actions.refreshDriveStatus();
      if (state.route === 'project-detail' && payload.projectId === state.selectedProjectId) {
        actions.loadDriveFiles(state.selectedProjectId, { refresh: true, silent: true });
        actions.loadProjectLogs(state.selectedProjectId, { silent: true });
      }
      return;
    }

    if (eventName === 'activity:logged') {
      if (state.route === 'activity') {
        actions.loadWorkspaceLogs({ silent: true });
      } else if (
        state.route === 'project-detail' &&
        payload.projectId === state.selectedProjectId
      ) {
        actions.loadProjectLogs(state.selectedProjectId, { silent: true });
      }
    }
  },
});

const actions = {
  async refreshDriveStatus() {
    try {
      const { status } = await api.driveStatus();
      const changed = hasChanged(state.driveStatus, status);
      state.driveStatus = status;
      state.driveMode = status.mode;
      state.driveWarning = status.warning || null;
      if (state.user && changed && state.route === 'activity') safeRenderShell();
    } catch {
      // ignore transient status poll error
    }
  },

  async loadTeam() {
    const { team } = await api.team();
    state.team = team;
  },

  async loadProjects({ silent = false } = {}) {
    if (!silent) {
      state.projectsLoading = true;
      safeRenderShell({ force: true });
    }
    let changed = true;
    try {
      const { projects } = await api.listProjects({
        status: state.projectFilterStatus,
        q: state.projectFilterQuery,
      });
      changed = hasChanged(state.projects, projects);
      state.projects = projects;
    } catch (err) {
      if (!silent) toast(err.message, 'error');
    } finally {
      state.projectsLoading = false;
      if (!silent || (state.route === 'projects' && changed)) safeRenderShell({ force: !silent });
    }
  },

  async loadIdeas(projectId, { silent = false } = {}) {
    try {
      const { ideas } = await api.listIdeas(projectId, { status: state.ideaFilterStatus });
      const changed = hasChanged(state.ideas, ideas);
      state.ideas = ideas;
      if (state.route === 'project-detail' && state.selectedProjectId === projectId && (!silent || changed)) {
        safeRenderShell({ force: !silent });
      }
    } catch (err) {
      if (!silent) toast(err.message, 'error');
    }
  },

  async loadProjectTasks(projectId, { silent = false } = {}) {
    try {
      const { tasks } = await api.listTasks({ projectId });
      const changed = hasChanged(state.projectTasks, tasks);
      state.projectTasks = tasks;
      if (state.route === 'project-detail' && state.selectedProjectId === projectId && (!silent || changed)) {
        safeRenderShell({ force: !silent });
      }
    } catch (err) {
      if (!silent) toast(err.message, 'error');
    }
  },

  async loadDriveFiles(projectId, { refresh = false, silent = false } = {}) {
    const project = state.currentProject?.id === projectId ? state.currentProject : null;
    const folderId = project?.drive_folder_id || project?.driveFolderId || '';
    if (!silent) {
      state.driveLoading = true;
      state.driveError = null;
      renderShell();
    }
    try {
      const res = await api.listDriveFiles(projectId, folderId, { refresh });
      state.driveFiles = res.files || [];
      state.driveFolderConfigured = res.folderConfigured !== false;
      state.driveMode = res.mode || state.driveMode;
      state.driveWarning = res.warning || null;
      state.driveError = null;
    } catch (err) {
      state.driveFiles = [];
      state.driveError = {
        code: err.code,
        message: err.message,
        googleReason: err.googleReason || null,
        oauthContext: err.oauthContext || null,
        driveFlags: err.driveFlags || null,
      };
      if (!silent) toast(err.message, 'error');
    } finally {
      state.driveLoading = false;
      if (state.route === 'project-detail' && state.selectedProjectId === projectId) {
        safeRenderShell({ force: !silent });
      }
    }
  },

  async loadProjectLogs(projectId, { silent = false } = {}) {
    try {
      const { logs } = await api.listActivityLogs({ projectId, limit: 80 });
      const changed = hasChanged(state.projectLogs, logs);
      state.projectLogs = logs;
      if (state.route === 'project-detail' && state.selectedProjectId === projectId && (!silent || changed)) {
        safeRenderShell({ force: !silent });
      }
    } catch (err) {
      if (!silent) toast(err.message, 'error');
    }
  },

  async loadProjectDetail(projectId, { refreshDrive = false } = {}) {
    try {
      const { project } = await api.getProject(projectId);
      state.currentProject = project;
      state.selectedProjectId = projectId;
      state.route = 'project-detail';
      renderShell();
      await Promise.all([
        actions.loadIdeas(projectId, { silent: true }),
        actions.loadProjectTasks(projectId, { silent: true }),
        actions.loadProjectLogs(projectId, { silent: true }),
        actions.loadDriveFiles(projectId, { refresh: refreshDrive, silent: true }),
      ]);
      safeRenderShell();
    } catch (err) {
      toast(err.message, 'error');
      actions.navigate('projects');
    }
  },

  async openProject(projectId, initialTab = 'ideas') {
    state.detailTab = initialTab;
    state.ideaFilterStatus = '';
    await actions.loadProjectDetail(projectId);
  },

  switchDetailTab(tab) {
    state.detailTab = tab;
    shouldAnimateNextRender = true;
    renderShell();
    if (tab === 'drive' && state.selectedProjectId) {
      actions.loadDriveFiles(state.selectedProjectId, { silent: true });
    }
  },

  async loadAgenda({ silent = false } = {}) {
    if (!silent) {
      state.agendaLoading = true;
      safeRenderShell({ force: true });
    }
    let changed = true;
    try {
      const { tasks } = await api.listTasks({
        projectId: state.agendaFilterProject,
        assigneeId: state.agendaFilterAssignee,
        status: state.agendaFilterStatus,
      });
      changed = hasChanged(state.agendaTasks, tasks);
      state.agendaTasks = tasks;
    } catch (err) {
      if (!silent) toast(err.message, 'error');
    } finally {
      state.agendaLoading = false;
      if (state.route === 'agenda' && (!silent || changed)) safeRenderShell({ force: !silent });
    }
  },

  async loadStickyNotes({ silent = false } = {}) {
    if (!silent) {
      state.stickyNotesLoading = true;
      safeRenderShell({ force: true });
    }
    let changed = true;
    try {
      const { notes } = await api.listStickyNotes({
        color: state.stickyFilterColor,
        q: state.stickyFilterQuery,
      });
      changed = hasChanged(state.stickyNotes, notes);
      state.stickyNotes = notes;
    } catch (err) {
      if (!silent) toast(err.message, 'error');
    } finally {
      state.stickyNotesLoading = false;
      if (state.route === 'notes' && (!silent || changed)) safeRenderShell({ force: !silent });
    }
  },

  async loadWorkspaceLogs({ silent = false } = {}) {
    try {
      const { logs } = await api.listActivityLogs({
        projectId: state.logFilterProject,
        entityType: state.logFilterEntity,
        limit: 120,
      });
      const changed = hasChanged(state.workspaceLogs, logs);
      state.workspaceLogs = logs;
      if (state.route === 'activity' && (!silent || changed)) safeRenderShell({ force: !silent });
    } catch (err) {
      if (!silent) toast(err.message, 'error');
    }
  },

  async navigate(route) {
    state.route = route;
    shouldAnimateNextRender = true;
    renderShell();
    if (route === 'projects') {
      await actions.loadProjects();
    } else if (route === 'agenda') {
      await actions.loadProjects({ silent: true });
      await actions.loadAgenda();
    } else if (route === 'notes') {
      await actions.loadProjects({ silent: true });
      await actions.loadStickyNotes();
    } else if (route === 'activity') {
      await actions.refreshDriveStatus();
      await actions.loadProjects({ silent: true });
      await actions.loadWorkspaceLogs();
    }
  },
};

const cmdk = createCommandPaletteController(cmdkRoot, {
  state,
  actions,
  sidepeek,
  toggleTheme,
  toast,
});

const notifs = createNotificationController(notifRoot, {
  state,
  actions,
  sidepeek,
  toast,
  onBadgeChange: () => safeRenderShell(),
});

function renderAuth() {
  renderAuthView(appRoot, {
    seedDemoData: state.config?.seedDemoData !== false,
    async onAuthenticated(user, publicConfig) {
      state.user = user;
      state.config = publicConfig || state.config;
      await bootstrapWorkspace();
    },
  });
}

async function bootstrapWorkspace() {
  await Promise.all([
    actions.loadTeam(),
    actions.refreshDriveStatus(),
    actions.loadProjects({ silent: true }),
    actions.loadAgenda({ silent: true }),
    actions.loadWorkspaceLogs({ silent: true }),
  ]);
  realtime.connect(state.config);
  state.route = 'projects';
  renderShell();
}

async function boot() {
  try {
    const res = await api.me();
    state.user = res.user;
    state.config = res.config;
    await bootstrapWorkspace();
  } catch (err) {
    if (err.status === 401) {
      renderAuth();
    } else {
      renderAuth();
      toast('Sunucu bağlantısı kontrol edilemedi.', 'error');
    }
  }
}

boot();
