import { api } from '../api.js';
import { icon } from '../icons.js';
import {
  PROJECT_STATUS_META,
  escapeHtml,
  formatDateTime,
  renderBadge,
} from '../utils.js';

export function renderProjectsView(container, { state, actions, openModal, toast }) {
  const totalProjects = state.projects.length;
  const activeCount = state.projects.filter((p) => p.status === 'active').length;
  const openTasks = state.projects.reduce((acc, p) => acc + (p.openTaskCount || 0), 0);
  const totalIdeas = state.projects.reduce((acc, p) => acc + (p.ideaCount || 0), 0);

  container.innerHTML = `
    <div class="stats-row">
      <div class="stat-card">
        <div class="stat-card-top">
          <div class="stat-label">Toplam Proje</div>
          <span class="stat-icon">${icon('folder', 16)}</span>
        </div>
        <div class="stat-value">${totalProjects}</div>
      </div>
      <div class="stat-card">
        <div class="stat-card-top">
          <div class="stat-label">Aktif Proje</div>
          <span class="stat-icon stat-icon-green">${icon('sparkles', 16)}</span>
        </div>
        <div class="stat-value">${activeCount}</div>
      </div>
      <div class="stat-card">
        <div class="stat-card-top">
          <div class="stat-label">Açık Görev</div>
          <span class="stat-icon stat-icon-amber">${icon('checkSquare', 16)}</span>
        </div>
        <div class="stat-value">${openTasks}</div>
      </div>
      <div class="stat-card">
        <div class="stat-card-top">
          <div class="stat-label">Ortak Fikir</div>
          <span class="stat-icon stat-icon-violet">${icon('lightbulb', 16)}</span>
        </div>
        <div class="stat-value">${totalIdeas}</div>
      </div>
    </div>

    <div class="toolbar">
      <div class="toolbar-group">
        <input id="proj-search" class="input" style="width:240px;" type="search" placeholder="Proje veya Drive klasör ID ara…" value="${escapeHtml(
          state.projectFilterQuery
        )}" />
        <select id="proj-status-filter" class="select" style="width:170px;">
          <option value="">Tüm Durumlar</option>
          ${Object.entries(PROJECT_STATUS_META)
            .map(
              ([key, meta]) =>
                `<option value="${key}" ${state.projectFilterStatus === key ? 'selected' : ''}>${escapeHtml(
                  meta.label
                )}</option>`
            )
            .join('')}
        </select>
      </div>
      <button type="button" class="btn btn-primary" id="btn-new-project">+ Yeni Proje</button>
    </div>

    ${
      state.projectsLoading
        ? `
          <div class="skeleton-grid">
            <div class="skeleton skeleton-card"></div>
            <div class="skeleton skeleton-card"></div>
            <div class="skeleton skeleton-card"></div>
          </div>
        `
        : state.projects.length === 0
        ? `
          <div class="empty-state">
            <strong>Proje bulunamadı.</strong><br/>
            Filtreleri temizleyin veya yeni bir proje oluşturarak başlayın.
          </div>
        `
        : `
          <div class="projects-grid">
            ${state.projects
              .map((p) => {
                const totalTasks = (p.openTaskCount || 0) + (p.doneTaskCount || 0);
                const pct = totalTasks > 0 ? Math.round(((p.doneTaskCount || 0) / totalTasks) * 100) : 0;
                return `
                  <article class="card project-card" data-open-project="${escapeHtml(p.id)}">
                    <div class="project-card-head">
                      <h3>${escapeHtml(p.name)}</h3>
                      ${renderBadge(PROJECT_STATUS_META, p.status)}
                    </div>
                    <p>${escapeHtml(p.description || 'Açıklama henüz eklenmemiş.')}</p>
                    <div>
                      <span class="drive-chip" title="Google Drive Klasör ID">
                        Drive: ${escapeHtml(p.drive_folder_id || p.driveFolderId || 'tanımsız')}
                      </span>
                    </div>
                    <div class="progress-track" title="Görev ilerlemesi: %${pct}">
                      <div class="progress-fill" style="width:${pct}%;"></div>
                    </div>
                    <div class="project-meta">
                      <span>${p.ideaCount} fikir (${p.approvedIdeaCount} onaylı)</span>
                      <span>·</span>
                      <span>${p.openTaskCount} açık / ${p.doneTaskCount} bitti (%${pct})</span>
                      <span class="project-open-hint" style="margin-left:auto;">Aç ${icon('arrowRight', 13)}</span>
                    </div>
                  </article>
                `;
              })
              .join('')}
          </div>
        `
    }
  `;

  const searchInput = container.querySelector('#proj-search');
  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.projectFilterQuery = searchInput.value;
      actions.loadProjects();
    }, 220);
  });

  container.querySelector('#proj-status-filter').addEventListener('change', (evt) => {
    state.projectFilterStatus = evt.target.value;
    actions.loadProjects();
  });

  container.querySelectorAll('[data-open-project]').forEach((card) => {
    card.addEventListener('click', () => {
      actions.openProject(card.dataset.openProject);
    });
  });

  container.querySelector('#btn-new-project').addEventListener('click', () => {
    openModal({
      title: 'Yeni Proje Oluştur',
      bodyHtml: `
        <form id="modal-project-form">
          <div class="field">
            <label for="np-name">Proje Adı *</label>
            <input id="np-name" class="input" required placeholder="Örn: Ürün Lansmanı Q3" />
          </div>
          <div class="form-grid-2">
            <div class="field">
              <label for="np-status">Durum</label>
              <select id="np-status" class="select">
                ${Object.entries(PROJECT_STATUS_META)
                  .map(
                    ([k, m]) =>
                      `<option value="${k}" ${k === 'active' ? 'selected' : ''}>${escapeHtml(m.label)}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="field">
              <label for="np-drive">drive_folder_id</label>
              <input id="np-drive" class="input mono" value="${escapeHtml(
                state.config?.driveRootFolderId || ''
              )}" placeholder="mock-folder-yeni-proje" />
            </div>
          </div>
          <div class="field">
            <label for="np-desc">Açıklama</label>
            <textarea id="np-desc" class="textarea" placeholder="Projenin kapsamı, hedefleri ve teslim beklentisi…"></textarea>
          </div>
          <div class="modal-foot">
            <button type="button" class="btn btn-secondary" data-modal-close>İptal</button>
            <button type="submit" class="btn btn-primary">Proje Oluştur</button>
          </div>
        </form>
      `,
      onBind(modalEl, close) {
        const form = modalEl.querySelector('#modal-project-form');
        form.addEventListener('submit', async (evt) => {
          evt.preventDefault();
          const btn = form.querySelector('button[type="submit"]');
          btn.disabled = true;
          try {
            const payload = {
              name: form.querySelector('#np-name').value.trim(),
              status: form.querySelector('#np-status').value,
              driveFolderId: form.querySelector('#np-drive').value.trim(),
              description: form.querySelector('#np-desc').value.trim(),
            };
            const { project } = await api.createProject(payload);
            close();
            toast(`"${project.name}" projesi oluşturuldu.`, 'success');
            actions.openProject(project.id);
          } catch (err) {
            btn.disabled = false;
            toast(err.message, 'error');
          }
        });
      },
    });
  });
}
