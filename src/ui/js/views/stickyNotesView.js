import { api } from '../api.js';
import { icon } from '../icons.js';
import { renderTextWithMentions } from '../notifications.js';
import { escapeHtml, formatDateTime, getInitials, renderNameWithRole, resolveMemberRole } from '../utils.js';

const STICKY_COLORS = [
  { key: 'amber', label: 'Sarı' },
  { key: 'rose', label: 'Pembe' },
  { key: 'sky', label: 'Mavi' },
  { key: 'emerald', label: 'Yeşil' },
  { key: 'violet', label: 'Mor' },
  { key: 'orange', label: 'Turuncu' },
];

export function renderStickyNotesView(container, { state, actions, openModal, toast }) {
  const notes = state.stickyNotes || [];
  const activeColor = state.stickyDraftColor || 'amber';

  container.innerHTML = `
    <div class="sticky-composer card sticky-composer-${escapeHtml(activeColor)}">
      <form id="sticky-quick-form">
        <div class="sticky-composer-top">
          <input id="sn-title" class="sticky-title-input" placeholder="Fikir başlığı (opsiyonel)…" autocomplete="off" />
          <div class="sticky-color-picker" role="radiogroup" aria-label="Not Rengi">
            ${STICKY_COLORS.map(
              (c) => `
                <button type="button" class="color-dot color-dot-${c.key} ${
                  activeColor === c.key ? 'active' : ''
                }" data-draft-color="${c.key}" title="${c.label}" aria-label="${c.label}"></button>
              `
            ).join('')}
          </div>
        </div>
        <textarea id="sn-content" class="sticky-body-input" rows="2" required placeholder="Aklına gelen fikri hemen buraya yaz… (Ctrl+Enter ile anında yapıştır)"></textarea>
        <div class="sticky-composer-foot">
          <div class="toolbar-group">
            <select id="sn-project" class="select" style="width:190px; padding:5px 10px; font-size:12px;">
              <option value="">Genel Fikir (Projesiz)</option>
              ${(state.projects || [])
                .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`)
                .join('')}
            </select>
            <label style="display:inline-flex; align-items:center; gap:5px; font-size:12px; color:var(--text-muted); cursor:pointer;">
              <input id="sn-pin" type="checkbox" style="cursor:pointer;" />
              Sabitle
            </label>
          </div>
          <button type="submit" class="btn btn-primary btn-sm">
            ${icon('plus', 14)} Not Yapıştır
          </button>
        </div>
      </form>
    </div>

    <div class="toolbar" style="margin-top:16px;">
      <div class="toolbar-group">
        <input id="sn-search" class="input" style="width:220px;" type="search" placeholder="Fikir notlarında ara…" value="${escapeHtml(
          state.stickyFilterQuery || ''
        )}" />
        <div class="sticky-filter-dots">
          <button type="button" class="focus-pill ${!state.stickyFilterColor ? 'active' : ''}" data-filter-color="">
            Tümü (${notes.length})
          </button>
          ${STICKY_COLORS.map(
            (c) => `
              <button type="button" class="color-dot color-dot-${c.key} ${
                state.stickyFilterColor === c.key ? 'active' : ''
              }" data-filter-color="${c.key}" title="${c.label} notları filtrele"></button>
            `
          ).join('')}
        </div>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" id="btn-sn-refresh">Yenile</button>
    </div>

    ${
      state.stickyNotesLoading
        ? `
          <div class="skeleton-grid">
            <div class="skeleton skeleton-card"></div>
            <div class="skeleton skeleton-card"></div>
            <div class="skeleton skeleton-card"></div>
          </div>
        `
        : notes.length === 0
          ? `
            <div class="empty-state">
              <div style="margin-bottom:8px; color:var(--primary);">${icon('lightbulb', 28)}</div>
              <strong>Fikir panosu henüz boş.</strong><br/>
              Yukarıdaki kutuya aklına gelen ilk fikri yazıp rengini seçerek anında yapıştırabilirsin!
            </div>
          `
          : `
            <div class="sticky-board">
              ${notes
                .map(
                  (n) => `
                    <article class="sticky-note sticky-note-${escapeHtml(n.color)} ${
                      n.pinned ? 'is-pinned' : ''
                    }" data-note-id="${escapeHtml(n.id)}">
                      <div class="sticky-note-head">
                        <div class="toolbar-group" style="gap:6px;">
                          ${
                            n.pinned
                              ? `<span class="sticky-pin-tag" title="Sabitlenmiş not">📌 Sabit</span>`
                              : ''
                          }
                          ${
                            n.projectName
                              ? `<span class="sticky-proj-tag">${escapeHtml(n.projectName)}</span>`
                              : ''
                          }
                        </div>
                        <div class="sticky-note-actions">
                          <button type="button" class="sticky-icon-btn ${
                            n.pinned ? 'active' : ''
                          }" data-toggle-pin="${escapeHtml(n.id)}" title="${
                            n.pinned ? 'Sabitlemeyi kaldır' : 'Üste sabitle'
                          }">📌</button>
                          <button type="button" class="sticky-icon-btn" data-edit-note="${escapeHtml(
                            n.id
                          )}" title="Düzenle">✎</button>
                          <button type="button" class="sticky-icon-btn" data-delete-note="${escapeHtml(
                            n.id
                          )}" title="Sil">✕</button>
                        </div>
                      </div>

                      ${n.title ? `<h4 class="sticky-note-title">${escapeHtml(n.title)}</h4>` : ''}
                      <p class="sticky-note-content">${renderTextWithMentions(n.content)}</p>

                      <div class="sticky-note-foot">
                        <div class="toolbar-group" style="gap:6px;">
                          <span class="avatar avatar-sm" style="background:${escapeHtml(
                            n.authorColor || '#64748b'
                          )}">${escapeHtml(getInitials(n.authorName))}</span>
                          <span style="font-size:11px; opacity:0.9;">
                            ${renderNameWithRole(
                              n.authorName.split(' ')[0],
                              resolveMemberRole(state.team, {
                                userId: n.authorId || n.author_id,
                                name: n.authorName,
                              }),
                              { compact: true }
                            )} · ${escapeHtml(formatDateTime(n.updatedAt || n.createdAt))}
                          </span>
                        </div>
                        <div class="sticky-mini-colors">
                          ${STICKY_COLORS.map(
                            (c) => `
                              <button type="button" class="color-dot-xs color-dot-${c.key} ${
                                n.color === c.key ? 'active' : ''
                              }" data-recolor-note="${escapeHtml(n.id)}" data-color="${c.key}" title="${
                                c.label
                              }"></button>
                            `
                          ).join('')}
                        </div>
                      </div>
                    </article>
                  `
                )
                .join('')}
            </div>
          `
    }
  `;

  // Composer color picker
  container.querySelectorAll('[data-draft-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.stickyDraftColor = btn.dataset.draftColor;
      const composer = container.querySelector('.sticky-composer');
      if (composer) {
        STICKY_COLORS.forEach((c) => composer.classList.remove(`sticky-composer-${c.key}`));
        composer.classList.add(`sticky-composer-${state.stickyDraftColor}`);
      }
      container.querySelectorAll('[data-draft-color]').forEach((b) => {
        b.classList.toggle('active', b.dataset.draftColor === state.stickyDraftColor);
      });
    });
  });

  // Ctrl+Enter quick submit
  const contentInput = container.querySelector('#sn-content');
  const quickForm = container.querySelector('#sticky-quick-form');
  if (contentInput && quickForm) {
    contentInput.addEventListener('keydown', (evt) => {
      if ((evt.ctrlKey || evt.metaKey) && evt.key === 'Enter') {
        evt.preventDefault();
        quickForm.requestSubmit();
      }
    });
  }

  quickForm?.addEventListener('submit', async (evt) => {
    evt.preventDefault();
    const btn = quickForm.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await api.createStickyNote({
        title: quickForm.querySelector('#sn-title').value.trim(),
        content: quickForm.querySelector('#sn-content').value.trim(),
        projectId: quickForm.querySelector('#sn-project').value || null,
        color: state.stickyDraftColor || 'amber',
        pinned: quickForm.querySelector('#sn-pin').checked,
      });
      toast('Fikir notu panoya yapıştırıldı!', 'success');
      await actions.loadStickyNotes();
    } catch (err) {
      btn.disabled = false;
      toast(err.message, 'error');
    }
  });

  // Search & color filters
  const searchInput = container.querySelector('#sn-search');
  let searchTimer = null;
  searchInput?.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.stickyFilterQuery = searchInput.value;
      actions.loadStickyNotes();
    }, 220);
  });

  container.querySelectorAll('[data-filter-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.stickyFilterColor = btn.dataset.filterColor;
      actions.loadStickyNotes();
    });
  });

  container.querySelector('#btn-sn-refresh')?.addEventListener('click', () => {
    actions.loadStickyNotes();
  });

  // Pin toggle
  container.querySelectorAll('[data-toggle-pin]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = notes.find((n) => n.id === btn.dataset.togglePin);
      if (!target) return;
      try {
        await api.updateStickyNote(target.id, { pinned: !target.pinned });
        await actions.loadStickyNotes({ silent: true });
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  // Instant recolor
  container.querySelectorAll('[data-recolor-note]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api.updateStickyNote(btn.dataset.recolorNote, { color: btn.dataset.color });
        await actions.loadStickyNotes({ silent: true });
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  // Delete note
  container.querySelectorAll('[data-delete-note]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!window.confirm('Bu yapışkan notu silmek istiyor musunuz?')) return;
      try {
        await api.deleteStickyNote(btn.dataset.deleteNote);
        toast('Not silindi.', 'info');
        await actions.loadStickyNotes({ silent: true });
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  // Edit note modal (+ optional convert to task)
  container.querySelectorAll('[data-edit-note]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = notes.find((n) => n.id === btn.dataset.editNote);
      if (!target) return;
      openModal({
        title: 'Yapışkan Notu Düzenle',
        bodyHtml: `
          <form id="modal-edit-sticky">
            <div class="field">
              <label for="esn-title">Başlık</label>
              <input id="esn-title" class="input" value="${escapeHtml(target.title)}" placeholder="Opsiyonel başlık" />
            </div>
            <div class="field">
              <label for="esn-content">Not İçeriği *</label>
              <textarea id="esn-content" class="textarea" required style="min-height:110px;">${escapeHtml(
                target.content
              )}</textarea>
            </div>
            <div class="form-grid-2">
              <div class="field">
                <label for="esn-project">Bağlı Proje</label>
                <select id="esn-project" class="select">
                  <option value="">Genel Fikir (Projesiz)</option>
                  ${(state.projects || [])
                    .map(
                      (p) =>
                        `<option value="${escapeHtml(p.id)}" ${
                          target.projectId === p.id ? 'selected' : ''
                        }>${escapeHtml(p.name)}</option>`
                    )
                    .join('')}
                </select>
              </div>
              <div class="field">
                <label for="esn-color">Renk</label>
                <select id="esn-color" class="select">
                  ${STICKY_COLORS.map(
                    (c) =>
                      `<option value="${c.key}" ${target.color === c.key ? 'selected' : ''}>${c.label}</option>`
                  ).join('')}
                </select>
              </div>
            </div>
            <div class="modal-foot" style="justify-content:space-between;">
              ${
                (state.projects || []).length > 0
                  ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-sticky-to-task">→ Göreve Dönüştür</button>`
                  : '<span></span>'
              }
              <div class="toolbar-group">
                <button type="button" class="btn btn-secondary" data-modal-close>İptal</button>
                <button type="submit" class="btn btn-primary">Kaydet</button>
              </div>
            </div>
          </form>
        `,
        onBind(modalEl, close) {
          const form = modalEl.querySelector('#modal-edit-sticky');
          form.addEventListener('submit', async (evt) => {
            evt.preventDefault();
            const submitBtn = form.querySelector('button[type="submit"]');
            submitBtn.disabled = true;
            try {
              await api.updateStickyNote(target.id, {
                title: form.querySelector('#esn-title').value.trim(),
                content: form.querySelector('#esn-content').value.trim(),
                projectId: form.querySelector('#esn-project').value || null,
                color: form.querySelector('#esn-color').value,
              });
              close();
              toast('Not güncellendi.', 'success');
              await actions.loadStickyNotes({ silent: true });
            } catch (err) {
              submitBtn.disabled = false;
              toast(err.message, 'error');
            }
          });

          modalEl.querySelector('#btn-sticky-to-task')?.addEventListener('click', async () => {
            const chosenProj =
              form.querySelector('#esn-project').value || state.projects[0]?.id;
            if (!chosenProj) return;
            try {
              await api.createTask(chosenProj, {
                title: form.querySelector('#esn-title').value.trim() || target.content.slice(0, 80),
                description: form.querySelector('#esn-content').value.trim(),
                status: 'todo',
                priority: 'ORTA',
              });
              close();
              toast('Yapışkan not göreve dönüştürüldü!', 'success');
              actions.openProject(chosenProj, 'tasks');
            } catch (err) {
              toast(err.message, 'error');
            }
          });
        },
      });
    });
  });
}
