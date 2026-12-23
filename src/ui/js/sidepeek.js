import { api } from './api.js';
import {
  IDEA_STATUS_META,
  TASK_PRIORITY_META,
  TASK_STATUS_META,
  escapeHtml,
  formatDateTime,
  getInitials,
  renderBadge,
} from './utils.js';

export function createSidepeekController(rootEl) {
  let escHandler = null;

  function close() {
    if (escHandler) {
      document.removeEventListener('keydown', escHandler);
      escHandler = null;
    }
    rootEl.innerHTML = '';
  }

  function open({ title, badgeHtml = '', bodyHtml, onBind }) {
    close();
    rootEl.innerHTML = `
      <div class="sidepeek-backdrop" id="active-sidepeek-backdrop">
        <aside class="sidepeek-panel" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
          <div class="sidepeek-head">
            <div class="toolbar-group" style="min-width:0;">
              <h3 style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(
                title
              )}</h3>
              ${badgeHtml}
            </div>
            <button type="button" class="btn btn-ghost btn-sm" data-sidepeek-close title="Kapat (Esc)">✕</button>
          </div>
          <div class="sidepeek-body">${bodyHtml}</div>
        </aside>
      </div>
    `;

    rootEl.querySelectorAll('[data-sidepeek-close]').forEach((el) => {
      el.addEventListener('click', close);
    });
    const backdrop = rootEl.querySelector('#active-sidepeek-backdrop');
    backdrop.addEventListener('click', (evt) => {
      if (evt.target === backdrop) close();
    });

    escHandler = (evt) => {
      if (evt.key === 'Escape') close();
    };
    document.addEventListener('keydown', escHandler);

    onBind?.(rootEl.querySelector('.sidepeek-panel'), close);
  }

  function openTask(task, { state, actions, toast }) {
    if (!task) return;
    const dueDate = task.due_date || task.dueDate || '';
    const assigneeId = task.assignee_id || task.assigneeId || '';
    const projectId = task.project_id || task.projectId || state.selectedProjectId;

    open({
      title: 'Görev Detayı',
      badgeHtml: renderBadge(TASK_STATUS_META, task.status),
      bodyHtml: `
        <form id="sp-task-form">
          <div class="field">
            <label for="sp-t-title">Görev Başlığı *</label>
            <input id="sp-t-title" class="input" required value="${escapeHtml(task.title)}" />
          </div>
          <div class="field">
            <label for="sp-t-desc">Açıklama</label>
            <textarea id="sp-t-desc" class="textarea" style="min-height:96px;" placeholder="Görev notları, beklentiler, linkler…">${escapeHtml(
              task.description || ''
            )}</textarea>
          </div>
          <div class="form-grid-2">
            <div class="field">
              <label for="sp-t-status">Durum</label>
              <select id="sp-t-status" class="select">
                ${Object.entries(TASK_STATUS_META)
                  .map(
                    ([k, m]) =>
                      `<option value="${k}" ${task.status === k ? 'selected' : ''}>${escapeHtml(
                        m.label
                      )}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="field">
              <label for="sp-t-priority">Öncelik</label>
              <select id="sp-t-priority" class="select">
                ${Object.entries(TASK_PRIORITY_META)
                  .map(
                    ([k, m]) =>
                      `<option value="${k}" ${task.priority === k ? 'selected' : ''}>${escapeHtml(
                        m.label
                      )}</option>`
                  )
                  .join('')}
              </select>
            </div>
          </div>
          <div class="form-grid-2">
            <div class="field">
              <label for="sp-t-assignee">Sorumlu</label>
              <select id="sp-t-assignee" class="select">
                <option value="">Atanmamış</option>
                ${(state.team || [])
                  .map(
                    (u) =>
                      `<option value="${escapeHtml(u.id)}" data-name="${escapeHtml(u.name)}" ${
                        assigneeId === u.id ? 'selected' : ''
                      }>${escapeHtml(u.name)}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="field">
              <label for="sp-t-due">Son Teslim Tarihi</label>
              <input id="sp-t-due" class="input" type="date" value="${escapeHtml(dueDate)}" />
            </div>
          </div>
          <div style="font-size:12px; color:var(--text-subtle); margin-bottom:14px;">
            Son güncelleme: <strong>${escapeHtml(
              formatDateTime(task.updated_at || task.updatedAt || task.created_at || task.createdAt)
            )}</strong>
          </div>
          <div class="toolbar" style="margin-bottom:0;">
            <button type="button" class="btn btn-danger btn-sm" id="sp-t-delete">Görevi Sil</button>
            <div class="toolbar-group">
              <button type="button" class="btn btn-secondary btn-sm" data-sidepeek-close>Kapat</button>
              <button type="submit" class="btn btn-primary btn-sm">Kaydet</button>
            </div>
          </div>
        </form>
      `,
      onBind(panelEl, closePanel) {
        const form = panelEl.querySelector('#sp-task-form');
        form.addEventListener('submit', async (evt) => {
          evt.preventDefault();
          const btn = form.querySelector('button[type="submit"]');
          btn.disabled = true;
          try {
            const assigneeSel = form.querySelector('#sp-t-assignee');
            const selectedOpt = assigneeSel.options[assigneeSel.selectedIndex];
            await api.updateTask(task.id, {
              title: form.querySelector('#sp-t-title').value.trim(),
              description: form.querySelector('#sp-t-desc').value.trim(),
              status: form.querySelector('#sp-t-status').value,
              priority: form.querySelector('#sp-t-priority').value,
              assigneeId: assigneeSel.value || null,
              assignee: selectedOpt?.dataset?.name || '',
              dueDate: form.querySelector('#sp-t-due').value || null,
            });
            closePanel();
            toast('Görev güncellendi.', 'success');
            if (state.route === 'project-detail' && projectId) {
              await Promise.all([
                actions.loadProjectTasks(projectId),
                actions.loadProjectLogs(projectId, { silent: true }),
              ]);
            } else if (state.route === 'agenda') {
              await actions.loadAgenda();
            }
          } catch (err) {
            btn.disabled = false;
            toast(err.message, 'error');
          }
        });

        panelEl.querySelector('#sp-t-delete').addEventListener('click', async () => {
          if (!window.confirm(`"${task.title}" görevini silmek istiyor musunuz?`)) return;
          try {
            await api.deleteTask(task.id);
            closePanel();
            toast('Görev silindi.', 'info');
            if (state.route === 'project-detail' && projectId) {
              await Promise.all([
                actions.loadProjectTasks(projectId),
                actions.loadProjectLogs(projectId, { silent: true }),
              ]);
            } else if (state.route === 'agenda') {
              await actions.loadAgenda();
            }
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      },
    });
  }

  function openIdea(idea, { state, actions, toast }) {
    if (!idea) return;
    const projectId = idea.project_id || idea.projectId || state.selectedProjectId;
    const comments = idea.comments || [];

    open({
      title: 'Fikir Detayı',
      badgeHtml: renderBadge(IDEA_STATUS_META, idea.status),
      bodyHtml: `
        <form id="sp-idea-form">
          <div class="field">
            <label for="sp-i-title">Başlık *</label>
            <input id="sp-i-title" class="input" required value="${escapeHtml(idea.title)}" />
          </div>
          <div class="form-grid-2">
            <div class="field">
              <label for="sp-i-status">Durum</label>
              <select id="sp-i-status" class="select">
                ${Object.entries(IDEA_STATUS_META)
                  .map(
                    ([k, m]) =>
                      `<option value="${k}" ${idea.status === k ? 'selected' : ''}>${escapeHtml(
                        m.label
                      )}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="field">
              <label for="sp-i-tags">Etiketler (virgülle)</label>
              <input id="sp-i-tags" class="input" value="${escapeHtml((idea.tags || []).join(', '))}" />
            </div>
          </div>
          <div class="field">
            <label for="sp-i-content">İçerik / Detay</label>
            <textarea id="sp-i-content" class="textarea" style="min-height:110px;">${escapeHtml(
              idea.content || idea.description || ''
            )}</textarea>
          </div>
          <div style="font-size:12px; color:var(--text-subtle); margin-bottom:14px;">
            Yazar: <strong>${escapeHtml(idea.author_name || idea.authorName)}</strong> ·
            ${escapeHtml(formatDateTime(idea.created_at || idea.createdAt))}
          </div>
          <div class="toolbar" style="margin-bottom:20px;">
            <button type="button" class="btn btn-danger btn-sm" id="sp-i-delete">Fikri Sil</button>
            <div class="toolbar-group">
              <button type="button" class="btn btn-secondary btn-sm" data-sidepeek-close>Kapat</button>
              <button type="submit" class="btn btn-primary btn-sm">Kaydet</button>
            </div>
          </div>
        </form>

        <div style="border-top:1px solid var(--border); padding-top:16px;">
          <h4 style="margin:0 0 12px; font-size:14px;">Yorumlar (${comments.length})</h4>
          <div class="idea-comments" style="border-top:none; padding-top:0;">
            ${
              comments.length === 0
                ? `<div style="font-size:12px; color:var(--text-subtle);">Henüz yorum yok.</div>`
                : comments
                    .map(
                      (c) => `
                        <div class="comment-item">
                          <span class="avatar avatar-sm" style="background:${escapeHtml(
                            c.authorColor || '#64748b'
                          )}">${escapeHtml(getInitials(c.author_name || c.authorName))}</span>
                          <div class="comment-body">
                            <div><strong>${escapeHtml(c.author_name || c.authorName)}</strong> ${escapeHtml(
                              c.body
                            )}</div>
                            <div class="comment-meta">${escapeHtml(
                              formatDateTime(c.created_at || c.createdAt)
                            )}</div>
                          </div>
                        </div>
                      `
                    )
                    .join('')
            }
            <form class="comment-form" id="sp-idea-comment-form">
              <input class="input" name="body" placeholder="Yorum yaz…" required />
              <button type="submit" class="btn btn-secondary btn-sm">Gönder</button>
            </form>
          </div>
        </div>
      `,
      onBind(panelEl, closePanel) {
        const form = panelEl.querySelector('#sp-idea-form');
        form.addEventListener('submit', async (evt) => {
          evt.preventDefault();
          const btn = form.querySelector('button[type="submit"]');
          btn.disabled = true;
          try {
            await api.updateIdea(idea.id, {
              title: form.querySelector('#sp-i-title').value.trim(),
              status: form.querySelector('#sp-i-status').value,
              tags: form.querySelector('#sp-i-tags').value.trim(),
              content: form.querySelector('#sp-i-content').value.trim(),
            });
            closePanel();
            toast('Fikir güncellendi.', 'success');
            if (projectId) {
              await Promise.all([
                actions.loadIdeas(projectId),
                actions.loadProjectLogs(projectId, { silent: true }),
              ]);
            }
          } catch (err) {
            btn.disabled = false;
            toast(err.message, 'error');
          }
        });

        panelEl.querySelector('#sp-i-delete').addEventListener('click', async () => {
          if (!window.confirm(`"${idea.title}" fikrini silmek istiyor musunuz?`)) return;
          try {
            await api.deleteIdea(idea.id);
            closePanel();
            toast('Fikir silindi.', 'info');
            if (projectId) {
              await Promise.all([
                actions.loadIdeas(projectId),
                actions.loadProjectLogs(projectId, { silent: true }),
              ]);
            }
          } catch (err) {
            toast(err.message, 'error');
          }
        });

        const commentForm = panelEl.querySelector('#sp-idea-comment-form');
        commentForm.addEventListener('submit', async (evt) => {
          evt.preventDefault();
          const input = commentForm.querySelector('input[name="body"]');
          const text = input.value.trim();
          if (!text) return;
          const btn = commentForm.querySelector('button[type="submit"]');
          btn.disabled = true;
          try {
            await api.addIdeaComment(idea.id, text);
            if (projectId) {
              await actions.loadIdeas(projectId, { silent: true });
              const refreshed = (state.ideas || []).find((i) => i.id === idea.id);
              if (refreshed) openIdea(refreshed, { state, actions, toast });
              actions.loadProjectLogs(projectId, { silent: true });
            }
          } catch (err) {
            btn.disabled = false;
            toast(err.message, 'error');
          }
        });
      },
    });
  }

  return { open, close, openTask, openIdea };
}
