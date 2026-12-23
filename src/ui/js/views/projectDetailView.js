import { api } from '../api.js';
import { icon } from '../icons.js';
import { renderTextWithMentions } from '../notifications.js';
import {
  IDEA_STATUS_META,
  PROJECT_STATUS_META,
  TASK_PRIORITY_META,
  TASK_STATUS_META,
  escapeHtml,
  formatBytes,
  formatDateOnly,
  formatDateTime,
  getActionBadge,
  getDueClass,
  getInitials,
  previewInitialFileName,
  previewNextFileName,
  renderBadge,
  renderNameWithRole,
  resolveMemberRole,
} from '../utils.js';

function getFileIconMeta(file) {
  const mime = String(file?.mimeType || '').toLowerCase();
  const name = String(file?.name || '').toLowerCase();
  if (mime.includes('pdf') || name.endsWith('.pdf')) return { label: 'PDF', cls: 'file-icon-pdf' };
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/.test(name)) {
    return { label: 'IMG', cls: 'file-icon-img' };
  }
  if (mime.includes('sheet') || mime.includes('excel') || mime.includes('csv') || /\.(xlsx?|csv)$/.test(name)) {
    return { label: 'XLS', cls: 'file-icon-sheet' };
  }
  if (mime.includes('word') || mime.includes('document') || /\.(docx?|md|txt)$/.test(name)) {
    return { label: 'DOC', cls: 'file-icon-doc' };
  }
  if (mime.includes('zip') || name.endsWith('.zip')) return { label: 'ZIP', cls: 'file-icon-zip' };
  return { label: 'FILE', cls: '' };
}

function renderIdeasTab(state) {
  const ideas = state.ideas || [];
  return `
    <div class="card" style="margin-bottom:16px;">
      <h4 style="margin:0 0 10px;">Yeni Fikir Ekle</h4>
      <form id="inline-idea-form">
        <div class="form-grid-2">
          <div class="field">
            <label for="ii-title">Başlık *</label>
            <input id="ii-title" class="input" required placeholder="Örn: Haftalık özet raporu otomasyonu" />
          </div>
          <div class="field">
            <label for="ii-tags">Etiketler (virgülle)</label>
            <input id="ii-tags" class="input" placeholder="tasarım, öncelik" />
          </div>
        </div>
        <div class="field">
          <label for="ii-content">İçerik / Detay</label>
          <textarea id="ii-content" class="textarea" style="min-height:60px;" placeholder="Fikrin amacı ve beklenen katkısı…"></textarea>
        </div>
        <div class="toolbar" style="margin-bottom:0;">
          <span style="font-size:12px; color:var(--text-subtle);">
            Yazar: <strong>${escapeHtml(state.user?.name || '')}</strong> · Diğer oturumlar yenilemeden anında görür.
          </span>
          <button type="submit" class="btn btn-primary btn-sm">Fikri Paylaş</button>
        </div>
      </form>
    </div>

    <div class="toolbar">
      <div class="toolbar-group">
        <select id="idea-status-filter" class="select" style="width:190px;">
          <option value="">Tüm Durumlar</option>
          ${Object.entries(IDEA_STATUS_META)
            .map(
              ([k, m]) =>
                `<option value="${k}" ${state.ideaFilterStatus === k ? 'selected' : ''}>${escapeHtml(
                  m.label
                )}</option>`
            )
            .join('')}
        </select>
        <span style="font-size:12px; color:var(--text-subtle);">${ideas.length} fikir listeleniyor</span>
      </div>
    </div>

    ${
      ideas.length === 0
        ? `<div class="empty-state">Seçili kritere uygun fikir yok. Yukarıdaki formdan ilk fikri ekleyin.</div>`
        : `
          <div class="ideas-list">
            ${ideas
              .map((idea) => {
                const voterIds = idea.voterIds || idea.voter_ids || [];
                const votedByMe = Boolean(state.user?.id && voterIds.includes(state.user.id));
                const voteCount = idea.voteCount ?? idea.vote_count ?? voterIds.length;
                return `
                  <article class="card idea-card" data-idea-id="${escapeHtml(idea.id)}">
                    <div class="idea-head">
                      <div class="idea-title-row">
                        <h4>${escapeHtml(idea.title)}</h4>
                        ${renderBadge(IDEA_STATUS_META, idea.status)}
                      </div>
                      <div class="toolbar-group">
                        <button type="button" class="btn-vote ${votedByMe ? 'voted' : ''}" data-vote-idea="${escapeHtml(
                          idea.id
                        )}" title="${votedByMe ? 'Oyunu geri çek' : 'Bu fikre oy ver'}">
                          👍 <span>${voteCount}</span>
                        </button>
                        <button type="button" class="btn btn-secondary btn-sm" data-convert-idea="${escapeHtml(
                          idea.id
                        )}" title="Fikri görev panosuna dönüştür">→ Göreve Dönüştür</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-open-idea="${escapeHtml(
                          idea.id
                        )}">Detay</button>
                        <select class="select" style="width:165px; padding:4px 8px; font-size:12px;" data-idea-status="${escapeHtml(
                          idea.id
                        )}">
                          ${Object.entries(IDEA_STATUS_META)
                            .map(
                              ([k, m]) =>
                                `<option value="${k}" ${idea.status === k ? 'selected' : ''}>${escapeHtml(
                                  m.label
                                )}</option>`
                            )
                            .join('')}
                        </select>
                        <button type="button" class="btn btn-danger btn-sm" data-delete-idea="${escapeHtml(
                          idea.id
                        )}">Sil</button>
                      </div>
                    </div>

                    ${
                      idea.content || idea.description
                        ? `<p style="margin:0; color:var(--text-muted);">${escapeHtml(
                            idea.content || idea.description
                          )}</p>`
                        : ''
                    }

                    <div class="toolbar-group" style="font-size:12px; color:var(--text-subtle);">
                      <span class="avatar avatar-sm" style="background:${escapeHtml(
                        idea.authorColor || '#64748b'
                      )}">${escapeHtml(getInitials(idea.author_name || idea.authorName))}</span>
                      <span>
                        ${renderNameWithRole(
                          idea.author_name || idea.authorName,
                          resolveMemberRole(state.team, {
                            userId: idea.author_id || idea.authorId,
                            name: idea.author_name || idea.authorName,
                          }),
                          { compact: true }
                        )} ·
                        ${escapeHtml(formatDateTime(idea.created_at || idea.createdAt))}
                      </span>
                      <div class="idea-tags" style="margin-left:auto;">
                        ${(idea.tags || [])
                          .map((tag) => `<span class="badge badge-slate">#${escapeHtml(tag)}</span>`)
                          .join('')}
                      </div>
                    </div>

                    <div class="idea-comments">
                      ${
                        (idea.comments || []).length === 0
                          ? `<div style="font-size:12px; color:var(--text-subtle);">Henüz yorum yok.</div>`
                          : (idea.comments || [])
                              .map(
                                (c) => `
                                  <div class="comment-item">
                                    <span class="avatar avatar-sm" style="background:${escapeHtml(
                                      c.authorColor || '#64748b'
                                    )}">${escapeHtml(getInitials(c.author_name || c.authorName))}</span>
                                    <div class="comment-body">
                                      <div>${renderNameWithRole(
                                        c.author_name || c.authorName,
                                        resolveMemberRole(state.team, {
                                          userId: c.author_id || c.authorId,
                                          name: c.author_name || c.authorName,
                                        }),
                                        { compact: true }
                                      )} ${renderTextWithMentions(c.body)}</div>
                                      <div class="comment-meta">${escapeHtml(
                                        formatDateTime(c.created_at || c.createdAt)
                                      )}</div>
                                    </div>
                                  </div>
                                `
                              )
                              .join('')
                      }
                      <form class="comment-form" data-comment-form="${escapeHtml(idea.id)}">
                        <input class="input" name="body" placeholder="Yorum ekle… (@isim ile bahsedebilirsiniz)" required />
                        <button type="submit" class="btn btn-secondary btn-sm">Gönder</button>
                      </form>
                    </div>
                  </article>
                `;
              })
              .join('')}
          </div>
        `
    }
  `;
}

function renderTasksTab(state) {
  const columns = [
    { key: 'todo', label: 'Yapılacak' },
    { key: 'doing', label: 'Devam Ediyor' },
    { key: 'done', label: 'Tamamlandı' },
  ];
  const tasks = state.projectTasks || [];

  return `
    <div class="card" style="margin-bottom:16px;">
      <form id="inline-task-form" class="toolbar" style="margin-bottom:0; align-items:flex-end;">
        <div style="flex:2; min-width:200px;">
          <label for="it-title" style="display:block; font-size:12px; font-weight:600; color:var(--text-muted); margin-bottom:4px;">Hızlı Görev Ekle *</label>
          <input id="it-title" class="input" required placeholder="Örn: Müşteri sunumunu hazırla" />
        </div>
        <div style="flex:1; min-width:150px;">
          <label for="it-assignee" style="display:block; font-size:12px; font-weight:600; color:var(--text-muted); margin-bottom:4px;">Sorumlu</label>
          <select id="it-assignee" class="select">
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
        <div style="min-width:150px;">
          <label for="it-due" style="display:block; font-size:12px; font-weight:600; color:var(--text-muted); margin-bottom:4px;">Son Teslim Tarihi</label>
          <input id="it-due" class="input" type="date" />
        </div>
        <button type="submit" class="btn btn-primary">+ Görev Ekle</button>
      </form>
    </div>

    <div style="font-size:12px; color:var(--text-subtle); margin-bottom:10px;">
      İpucu: Görev kartlarını sütunlar arasında <strong>sürükleyip bırakabilir</strong> veya detayı yan panelde açmak için karta tıklayabilirsiniz.
    </div>

    <div class="kanban">
      ${columns
        .map((col) => {
          const items = tasks.filter((t) => t.status === col.key);
          return `
            <section class="kanban-col" data-kanban-col="${col.key}">
              <div class="kanban-col-head">
                <span>${col.label}</span>
                <span class="badge badge-slate">${items.length}</span>
              </div>
              ${
                items.length === 0
                  ? `<div style="font-size:12px; color:var(--text-subtle); padding:14px 6px; text-align:center;">Kartı buraya sürükleyin</div>`
                  : items
                      .map((t) => {
                        const dueDate = t.due_date || t.dueDate;
                        const assignee = t.assignee || t.assigneeName || 'Atanmamış';
                        const subTotal = t.subtaskCount ?? (t.subtasks || []).length;
                        const subDone = t.subtaskDoneCount ?? (t.subtasks || []).filter((s) => s.done).length;
                        const subPct = subTotal > 0 ? Math.round((subDone / subTotal) * 100) : 0;
                        return `
                          <article class="task-card task-card-clickable" draggable="true" data-task-id="${escapeHtml(
                            t.id
                          )}" data-task-current-status="${escapeHtml(t.status)}">
                            <div class="toolbar-group" style="justify-content:space-between;">
                              <div class="toolbar-group" style="gap:6px;">
                                ${renderBadge(TASK_PRIORITY_META, t.priority)}
                                ${
                                  subTotal > 0
                                    ? `<span class="subtask-pill ${subDone === subTotal ? 'all-done' : ''}" title="Alt görevler">☑ ${subDone}/${subTotal}</span>`
                                    : ''
                                }
                              </div>
                              <button type="button" class="btn btn-ghost btn-sm" style="padding:2px 6px;" data-delete-task="${escapeHtml(
                                t.id
                              )}" title="Görevi sil">✕</button>
                            </div>
                            <h4>${escapeHtml(t.title)}</h4>
                            ${t.description ? `<p>${escapeHtml(t.description)}</p>` : ''}
                            ${
                              subTotal > 0
                                ? `<div class="progress-track" style="margin:2px 0 4px;"><div class="progress-fill" style="width:${subPct}%;"></div></div>`
                                : ''
                            }
                            <div class="task-footer">
                              <span class="${getDueClass(dueDate, t.status)}">
                                Teslim: ${escapeHtml(formatDateOnly(dueDate))}
                              </span>
                              <span>${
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
                              }</span>
                            </div>
                            <select class="select" style="padding:4px 8px; font-size:12px;" data-task-status="${escapeHtml(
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
                          </article>
                        `;
                      })
                      .join('')
              }
            </section>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderDriveTab(state) {
  const project = state.currentProject;
  const folderId = project.drive_folder_id || project.driveFolderId || '';
  const modeLabel =
    state.driveMode === 'live'
      ? 'Canlı Google Drive API v3 (OAuth 2.0)'
      : state.driveMode === 'mock_fallback'
        ? 'Mock Fallback (OAuth 2.0 Tanımlı Değil)'
        : 'Yerel Mock Drive Simülasyonu';
  const showOAuthConnect =
    Boolean(state.driveStatus?.oauthClientConfigured) && !state.driveStatus?.configured;

  const searchQ = String(state.driveSearchQuery || '').trim().toLowerCase();
  const visibleDriveFiles = searchQ
    ? state.driveFiles.filter((f) =>
        `${f.name} ${f.note || f.description || ''} ${f.versionLabel || ''}`.toLowerCase().includes(searchQ)
      )
    : state.driveFiles;

  return `
    <div class="toolbar">
      <div class="toolbar-group">
        <span class="drive-chip">drive_folder_id: ${escapeHtml(folderId || 'tanımsız')}</span>
        <span class="badge ${state.driveMode === 'live' ? 'badge-green' : 'badge-amber'}">${escapeHtml(
          modeLabel
        )}</span>
      </div>
      <div class="toolbar-group">
        <input id="drive-search" class="input" style="width:190px; padding:5px 10px; font-size:12px;" type="search" placeholder="Dosya ara…" value="${escapeHtml(
          state.driveSearchQuery || ''
        )}" />
        ${
          showOAuthConnect
            ? `<a class="btn btn-secondary btn-sm" href="/api/auth/login">Google Drive ile Bağlan (OAuth 2.0)</a>`
            : ''
        }
        <button type="button" class="btn btn-secondary btn-sm" id="btn-drive-refresh" ${
          state.driveLoading ? 'disabled' : ''
        }>Yenile</button>
        <button type="button" class="btn btn-primary btn-sm" id="btn-drive-upload" ${
          !folderId ? 'disabled' : ''
        }>+ Yeni Dosya Yükle</button>
      </div>
    </div>

    ${
      folderId
        ? `
          <div class="drive-dropzone" id="drive-dropzone" role="button" tabindex="0" aria-label="Dosyayı buraya sürükleyip bırakın veya tıklayın">
            <div style="margin-bottom:8px; color:var(--primary);">${icon('upload', 26)}</div>
            <div class="drive-dropzone-title">Dosyayı buraya sürükleyip bırakın veya seçmek için tıklayın</div>
            <div class="drive-dropzone-sub">
              Otomatik <code>_v1</code> versiyonlama · <strong>Sınırsız boyut</strong> (3 MB parçalı Google Drive Resumable Upload)
            </div>
            <input id="drive-drop-input" type="file" class="hidden" />
          </div>
        `
        : ''
    }

    ${
      state.driveWarning
        ? `<div class="warning-banner"><strong>Bilgi / Uyarı:</strong> ${escapeHtml(state.driveWarning)}</div>`
        : ''
    }

    ${
      !folderId
        ? `<div class="warning-banner">Bu projeye henüz <code>drive_folder_id</code> atanmamış. Dosya listelemek ve yüklemek için üstteki <strong>Projeyi Düzenle</strong> butonundan klasör ID girin.</div>`
        : ''
    }

    ${
      state.driveMode === 'live' &&
      folderId.startsWith('mock-folder-') &&
      state.config?.driveRootFolderId
        ? `<div class="warning-banner" style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px;">
            <span>Bu proje hâlâ örnek klasör ID'sine (<code class="mono">${escapeHtml(
              folderId
            )}</code>) bağlı. Canlı Google Drive'da kullanmak için ortak kök klasöre bağlayın.</span>
            <button type="button" class="btn btn-primary btn-sm" id="btn-bind-root-folder">Ortak Kök Klasöre Bağla</button>
          </div>`
        : ''
    }

    ${
      state.driveError
        ? `<div class="error-banner">
            <strong>Drive Hatası (${escapeHtml(state.driveError.code || 'ERROR')}${
              state.driveError.googleReason ? ` / ${escapeHtml(state.driveError.googleReason)}` : ''
            }):</strong> ${escapeHtml(state.driveError.message)}
            ${
              state.driveError.oauthContext?.connectedEmail || state.driveError.oauthContext?.grantedScopes
                ? `<div style="margin-top:6px; font-size:12px;">
                    ${
                      state.driveError.oauthContext?.connectedEmail
                        ? `Bağlı Hesap: <code class="mono">${escapeHtml(
                            state.driveError.oauthContext.connectedEmail
                          )}</code>`
                        : ''
                    }
                    ${
                      state.driveError.oauthContext?.grantedScopes
                        ? ` · Scope: <code class="mono">${escapeHtml(
                            state.driveError.oauthContext.grantedScopes
                          )}</code>`
                        : ''
                    }
                  </div>`
                : ''
            }
          </div>`
        : ''
    }

    ${
      state.driveLoading
        ? `
          <div class="skeleton-list">
            <div class="skeleton skeleton-row"></div>
            <div class="skeleton skeleton-row"></div>
            <div class="skeleton skeleton-row"></div>
          </div>
        `
        : !folderId
          ? ''
          : visibleDriveFiles.length === 0
            ? `<div class="empty-state">${
                searchQ
                  ? `"${escapeHtml(state.driveSearchQuery)}" ile eşleşen dosya bulunamadı.`
                  : 'Bu Drive klasöründe henüz dosya yok. Yukarıdaki alana sürükleyip bırakarak ilk dosyayı yükleyebilirsiniz.'
              }</div>`
            : `
              <div class="card" style="padding:0; overflow:hidden;">
                <div class="table-wrap">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>Dosya Adı</th>
                        <th>Versiyon</th>
                        <th>Boyut</th>
                        <th>Son Güncelleme</th>
                        <th style="text-align:right;">İşlemler</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${visibleDriveFiles
                        .map((f) => {
                          const icon = getFileIconMeta(f);
                          return `
                            <tr>
                              <td>
                                <div class="file-cell">
                                  <span class="file-icon ${icon.cls}">${icon.label}</span>
                                  <div>
                                    <strong class="mono">${escapeHtml(f.name)}</strong>
                                    ${
                                      f.note || f.description
                                        ? `<div style="font-size:11px; color:var(--text-subtle);">${escapeHtml(
                                            f.note || f.description
                                          )}</div>`
                                        : ''
                                    }
                                  </div>
                                </div>
                              </td>
                              <td><span class="badge badge-violet">${escapeHtml(
                                f.versionLabel || 'v1'
                              )}</span></td>
                              <td>${escapeHtml(formatBytes(f.size))}</td>
                              <td>${escapeHtml(formatDateTime(f.modifiedTime))}</td>
                              <td style="text-align:right; white-space:nowrap;">
                                <a class="btn btn-secondary btn-sm" href="${escapeHtml(
                                  api.driveDownloadUrl(project.id, folderId, f.id)
                                )}" download>İndir</a>
                                <button type="button" class="btn btn-primary btn-sm" data-update-file="${escapeHtml(
                                  f.id
                                )}">Güncelle</button>
                                ${
                                  f.webViewLink
                                    ? `<button type="button" class="btn btn-ghost btn-sm" data-copy-link="${escapeHtml(
                                        f.webViewLink
                                      )}" title="Drive linkini kopyala">Link</button>
                                       <a class="btn btn-ghost btn-sm" href="${escapeHtml(
                                         f.webViewLink
                                       )}" target="_blank" rel="noopener noreferrer">Aç</a>`
                                    : ''
                                }
                              </td>
                            </tr>
                          `;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>
              </div>
            `
    }

    <div class="info-banner" style="margin-top:16px;">
      <strong>Güvenlik Sınırı:</strong> Drive istekleri yalnızca backend proxy (<code>/api/drive/files</code>, <code>/api/drive/upload/init</code> + <code>/chunk</code>, <code>PATCH /api/drive/files/:id</code>) üzerinden çalışır ve her istekte <code>folderId</code> ile projenin <code>drive_folder_id</code> eşleşmesi doğrulanır. Büyük dosyalar 3 MB parçalarla Google Drive Resumable Upload üzerinden boyut sınırı olmadan aktarılır.
    </div>
  `;
}

function renderRecentActivitySection(state) {
  const logs = state.projectLogs || [];
  return `
    <section style="margin-top:28px; padding-top:22px; border-top:1px solid var(--border);">
      <div class="toolbar" style="margin-bottom:12px;">
        <div>
          <h3 style="margin:0; font-size:16px;">Son İşlemler <span class="mono" style="font-size:12px; color:var(--text-subtle);">(activity_logs)</span></h3>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="btn-refresh-project-logs">Yenile</button>
      </div>
      ${
        logs.length === 0
          ? `<div class="empty-state" style="padding:20px;">Bu proje için henüz işlem kaydı yok.</div>`
          : `
            <div class="activity-list">
              ${logs
                .slice(0, 20)
                .map((log) => {
                  const fileId = log.drive_file_id || log.driveFileId;
                  const metaObj = log.meta || log.metadata || {};
                  return `
                    <div class="activity-item">
                      <div class="activity-item-left">
                        <span class="badge ${getActionBadge(log.action)}">${escapeHtml(log.action)}</span>
                        <div>
                          <div class="activity-summary">${escapeHtml(log.summary || `${log.action} işlemi`)}</div>
                          <div class="activity-meta">
                            <strong>${escapeHtml(log.actor_name || log.actorName)}</strong> ·
                            ${escapeHtml(formatDateTime(log.created_at || log.createdAt))}
                            ${
                              fileId
                                ? ` · <span class="mono">drive_file_id: ${escapeHtml(fileId)}</span>`
                                : ''
                            }
                            ${
                              metaObj.fileName
                                ? ` · <span class="mono">${escapeHtml(metaObj.fileName)}</span>`
                                : ''
                            }
                          </div>
                        </div>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          `
      }
    </section>
  `;
}

export function renderProjectDetailView(container, { state, actions, openModal, sidepeek, toast }) {
  const project = state.currentProject;
  if (!project) {
    container.innerHTML = `<div class="empty-state">Proje yükleniyor…</div>`;
    return;
  }

  const folderId = project.drive_folder_id || project.driveFolderId || '';
  let tabContent = '';
  if (state.detailTab === 'tasks') tabContent = renderTasksTab(state);
  else if (state.detailTab === 'drive') tabContent = renderDriveTab(state);
  else tabContent = renderIdeasTab(state);

  container.innerHTML = `
    <div class="detail-header">
      <div>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-back-projects" style="margin-bottom:6px;">← Tüm Projeler</button>
        <div class="toolbar-group">
          <h2>${escapeHtml(project.name)}</h2>
          ${renderBadge(PROJECT_STATUS_META, project.status)}
        </div>
        <p>${escapeHtml(project.description || 'Bu proje için henüz açıklama girilmedi.')}</p>
        <div class="toolbar-group" style="margin-top:10px; font-size:12px; color:var(--text-subtle);">
          <span class="drive-chip">drive_folder_id: ${escapeHtml(folderId || 'tanımsız')}</span>
          <span>Son güncelleme: <strong>${escapeHtml(
            formatDateTime(project.updated_at || project.updatedAt)
          )}</strong></span>
        </div>
      </div>
      <div class="toolbar-group">
        <button type="button" class="btn btn-secondary btn-sm" id="btn-edit-project">Projeyi Düzenle</button>
        <button type="button" class="btn btn-danger btn-sm" id="btn-delete-project">Sil</button>
      </div>
    </div>

    <div class="tabs">
      <button type="button" class="tab-btn ${state.detailTab === 'ideas' ? 'active' : ''}" data-detail-tab="ideas">
        ${icon('lightbulb', 15)} Fikirler (${state.ideas.length})
      </button>
      <button type="button" class="tab-btn ${state.detailTab === 'tasks' ? 'active' : ''}" data-detail-tab="tasks">
        ${icon('checkSquare', 15)} Görevler (${state.projectTasks.length})
      </button>
      <button type="button" class="tab-btn ${state.detailTab === 'drive' ? 'active' : ''}" data-detail-tab="drive">
        ${icon('cloud', 15)} Drive Dosyaları (${state.driveFiles.length})
      </button>
    </div>

    <div>${tabContent}</div>

    ${renderRecentActivitySection(state)}
  `;

  container.querySelector('#btn-back-projects').addEventListener('click', () => {
    actions.navigate('projects');
  });

  container.querySelectorAll('[data-detail-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.switchDetailTab(btn.dataset.detailTab);
    });
  });

  const refreshLogsBtn = container.querySelector('#btn-refresh-project-logs');
  if (refreshLogsBtn) {
    refreshLogsBtn.addEventListener('click', () => actions.loadProjectLogs(project.id));
  }

  container.querySelector('#btn-edit-project').addEventListener('click', () => {
    openModal({
      title: 'Proje Bilgilerini Düzenle',
      bodyHtml: `
        <form id="modal-edit-project">
          <div class="field">
            <label for="ep-name">Proje Adı *</label>
            <input id="ep-name" class="input" required value="${escapeHtml(project.name)}" />
          </div>
          <div class="form-grid-2">
            <div class="field">
              <label for="ep-status">Durum</label>
              <select id="ep-status" class="select">
                ${Object.entries(PROJECT_STATUS_META)
                  .map(
                    ([k, m]) =>
                      `<option value="${k}" ${project.status === k ? 'selected' : ''}>${escapeHtml(m.label)}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="field">
              <label for="ep-drive">drive_folder_id</label>
              <input id="ep-drive" class="input mono" value="${escapeHtml(folderId)}" placeholder="Google Drive klasör ID" />
            </div>
          </div>
          <div class="field">
            <label for="ep-desc">Açıklama</label>
            <textarea id="ep-desc" class="textarea">${escapeHtml(project.description)}</textarea>
          </div>
          <div class="modal-foot">
            <button type="button" class="btn btn-secondary" data-modal-close>İptal</button>
            <button type="submit" class="btn btn-primary">Kaydet</button>
          </div>
        </form>
      `,
      onBind(modalEl, close) {
        const form = modalEl.querySelector('#modal-edit-project');
        form.addEventListener('submit', async (evt) => {
          evt.preventDefault();
          const btn = form.querySelector('button[type="submit"]');
          btn.disabled = true;
          try {
            const { project: updated } = await api.updateProject(project.id, {
              name: form.querySelector('#ep-name').value.trim(),
              status: form.querySelector('#ep-status').value,
              driveFolderId: form.querySelector('#ep-drive').value.trim(),
              description: form.querySelector('#ep-desc').value.trim(),
            });
            state.currentProject = updated;
            close();
            toast('Proje güncellendi.', 'success');
            actions.loadProjectDetail(project.id, { refreshDrive: true });
          } catch (err) {
            btn.disabled = false;
            toast(err.message, 'error');
          }
        });
      },
    });
  });

  container.querySelector('#btn-delete-project').addEventListener('click', async () => {
    if (!window.confirm(`"${project.name}" projesini ve bağlı fikir/görevleri silmek istiyor musunuz?`)) {
      return;
    }
    try {
      await api.deleteProject(project.id);
      toast('Proje silindi.', 'info');
      actions.navigate('projects');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  // Ideas bindings
  const inlineIdeaForm = container.querySelector('#inline-idea-form');
  if (inlineIdeaForm) {
    inlineIdeaForm.addEventListener('submit', async (evt) => {
      evt.preventDefault();
      const btn = inlineIdeaForm.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        await api.createIdea(project.id, {
          title: inlineIdeaForm.querySelector('#ii-title').value.trim(),
          content: inlineIdeaForm.querySelector('#ii-content').value.trim(),
          tags: inlineIdeaForm.querySelector('#ii-tags').value.trim(),
          authorName: state.user?.name || '',
        });
        toast('Fikir paylaşıldı.', 'success');
        await Promise.all([
          actions.loadIdeas(project.id),
          actions.loadProjectLogs(project.id, { silent: true }),
        ]);
      } catch (err) {
        btn.disabled = false;
        toast(err.message, 'error');
      }
    });
  }

  const ideaFilter = container.querySelector('#idea-status-filter');
  if (ideaFilter) {
    ideaFilter.addEventListener('change', (evt) => {
      state.ideaFilterStatus = evt.target.value;
      actions.loadIdeas(project.id);
    });
  }

  container.querySelectorAll('[data-vote-idea]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await api.toggleIdeaVote(btn.dataset.voteIdea);
        await Promise.all([
          actions.loadIdeas(project.id),
          actions.loadProjectLogs(project.id, { silent: true }),
        ]);
      } catch (err) {
        btn.disabled = false;
        toast(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('[data-convert-idea]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const res = await api.convertIdeaToTask(btn.dataset.convertIdea);
        toast(`"${res.task.title}" görev panosuna eklendi.`, 'success');
        await Promise.all([
          actions.loadIdeas(project.id, { silent: true }),
          actions.loadProjectTasks(project.id, { silent: true }),
          actions.loadProjectLogs(project.id, { silent: true }),
        ]);
        actions.switchDetailTab('tasks');
      } catch (err) {
        btn.disabled = false;
        toast(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('[data-open-idea]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = (state.ideas || []).find((i) => i.id === btn.dataset.openIdea);
      if (target && sidepeek) sidepeek.openIdea(target, { state, actions, toast });
    });
  });

  container.querySelectorAll('[data-idea-status]').forEach((select) => {
    select.addEventListener('change', async () => {
      try {
        await api.updateIdea(select.dataset.ideaStatus, { status: select.value });
        toast('Fikir durumu güncellendi.', 'success');
        await Promise.all([
          actions.loadIdeas(project.id),
          actions.loadProjectLogs(project.id, { silent: true }),
        ]);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('[data-delete-idea]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!window.confirm('Bu fikri silmek istiyor musunuz?')) return;
      try {
        await api.deleteIdea(btn.dataset.deleteIdea);
        toast('Fikir silindi.', 'info');
        await Promise.all([
          actions.loadIdeas(project.id),
          actions.loadProjectLogs(project.id, { silent: true }),
        ]);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('[data-comment-form]').forEach((form) => {
    form.addEventListener('submit', async (evt) => {
      evt.preventDefault();
      const input = form.querySelector('input[name="body"]');
      const text = input.value.trim();
      if (!text) return;
      const btn = form.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        await api.addIdeaComment(form.dataset.commentForm, text);
        input.value = '';
        await Promise.all([
          actions.loadIdeas(project.id),
          actions.loadProjectLogs(project.id, { silent: true }),
        ]);
      } catch (err) {
        btn.disabled = false;
        toast(err.message, 'error');
      }
    });
  });

  // Tasks bindings
  const inlineTaskForm = container.querySelector('#inline-task-form');
  if (inlineTaskForm) {
    inlineTaskForm.addEventListener('submit', async (evt) => {
      evt.preventDefault();
      const btn = inlineTaskForm.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const assigneeSelect = inlineTaskForm.querySelector('#it-assignee');
        const selectedOpt = assigneeSelect.options[assigneeSelect.selectedIndex];
        await api.createTask(project.id, {
          title: inlineTaskForm.querySelector('#it-title').value.trim(),
          assigneeId: assigneeSelect.value || null,
          assignee: selectedOpt?.dataset?.name || '',
          dueDate: inlineTaskForm.querySelector('#it-due').value || null,
          status: 'todo',
        });
        toast('Görev eklendi.', 'success');
        await Promise.all([
          actions.loadProjectTasks(project.id),
          actions.loadProjectLogs(project.id, { silent: true }),
        ]);
      } catch (err) {
        btn.disabled = false;
        toast(err.message, 'error');
      }
    });
  }

  container.querySelectorAll('[data-task-status]').forEach((select) => {
    select.addEventListener('change', async () => {
      try {
        await api.updateTask(select.dataset.taskStatus, { status: select.value });
        toast('Görev durumu güncellendi.', 'success');
        await Promise.all([
          actions.loadProjectTasks(project.id),
          actions.loadProjectLogs(project.id, { silent: true }),
        ]);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  // Kanban Drag & Drop + Sidepeek click
  let draggedTaskId = null;
  container.querySelectorAll('.task-card[data-task-id]').forEach((card) => {
    card.addEventListener('click', (evt) => {
      if (evt.target.closest('select, button, a, input')) return;
      const target = (state.projectTasks || []).find((t) => t.id === card.dataset.taskId);
      if (target && sidepeek) sidepeek.openTask(target, { state, actions, toast });
    });

    card.addEventListener('dragstart', (evt) => {
      draggedTaskId = card.dataset.taskId;
      card.classList.add('is-dragging');
      if (evt.dataTransfer) {
        evt.dataTransfer.effectAllowed = 'move';
        evt.dataTransfer.setData('text/plain', draggedTaskId);
      }
    });

    card.addEventListener('dragend', () => {
      card.classList.remove('is-dragging');
      draggedTaskId = null;
      container.querySelectorAll('.kanban-col.is-drag-over').forEach((c) => {
        c.classList.remove('is-drag-over');
      });
    });
  });

  container.querySelectorAll('.kanban-col[data-kanban-col]').forEach((colEl) => {
    const targetStatus = colEl.dataset.kanbanCol;
    colEl.addEventListener('dragover', (evt) => {
      evt.preventDefault();
      if (evt.dataTransfer) evt.dataTransfer.dropEffect = 'move';
      colEl.classList.add('is-drag-over');
    });
    colEl.addEventListener('dragleave', (evt) => {
      if (!colEl.contains(evt.relatedTarget)) {
        colEl.classList.remove('is-drag-over');
      }
    });
    colEl.addEventListener('drop', async (evt) => {
      evt.preventDefault();
      colEl.classList.remove('is-drag-over');
      const taskId = draggedTaskId || evt.dataTransfer?.getData('text/plain');
      if (!taskId) return;
      const task = (state.projectTasks || []).find((t) => t.id === taskId);
      if (!task || task.status === targetStatus) return;

      // Optimistic UI update
      const prevStatus = task.status;
      task.status = targetStatus;
      renderProjectDetailView(container, { state, actions, openModal, sidepeek, toast });

      try {
        await api.updateTask(taskId, { status: targetStatus });
        toast(`"${task.title}" → ${TASK_STATUS_META[targetStatus]?.label || targetStatus}`, 'success');
        await Promise.all([
          actions.loadProjectTasks(project.id, { silent: true }),
          actions.loadProjectLogs(project.id, { silent: true }),
        ]);
      } catch (err) {
        task.status = prevStatus;
        renderProjectDetailView(container, { state, actions, openModal, sidepeek, toast });
        toast(err.message, 'error');
      }
    });
  });

  container.querySelectorAll('[data-delete-task]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!window.confirm('Bu görevi silmek istiyor musunuz?')) return;
      try {
        await api.deleteTask(btn.dataset.deleteTask);
        toast('Görev silindi.', 'info');
        await Promise.all([
          actions.loadProjectTasks(project.id),
          actions.loadProjectLogs(project.id, { silent: true }),
        ]);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  // Drive bindings
  const bindRootBtn = container.querySelector('#btn-bind-root-folder');
  if (bindRootBtn) {
    bindRootBtn.addEventListener('click', async () => {
      const rootId = state.config?.driveRootFolderId;
      if (!rootId) return;
      bindRootBtn.disabled = true;
      try {
        const { project: updated } = await api.updateProject(project.id, {
          drive_folder_id: rootId,
        });
        state.currentProject = updated;
        toast(`Proje "${rootId}" klasörüne bağlandı.`, 'success');
        actions.loadProjectDetail(project.id, { refreshDrive: true });
      } catch (err) {
        bindRootBtn.disabled = false;
        toast(err.message, 'error');
      }
    });
  }

  const driveRefreshBtn = container.querySelector('#btn-drive-refresh');
  if (driveRefreshBtn) {
    driveRefreshBtn.addEventListener('click', () => {
      actions.loadDriveFiles(project.id, { refresh: true });
    });
  }

  const driveSearchInput = container.querySelector('#drive-search');
  if (driveSearchInput) {
    driveSearchInput.addEventListener('input', () => {
      state.driveSearchQuery = driveSearchInput.value;
      const pos = driveSearchInput.selectionStart;
      renderProjectDetailView(container, { state, actions, openModal, sidepeek, toast });
      const nextInput = container.querySelector('#drive-search');
      if (nextInput) {
        nextInput.focus();
        if (typeof pos === 'number') nextInput.setSelectionRange(pos, pos);
      }
    });
  }

  container.querySelectorAll('[data-copy-link]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const link = btn.dataset.copyLink;
      if (!link) return;
      try {
        await navigator.clipboard.writeText(link);
        toast('Google Drive bağlantısı panoya kopyalandı.', 'success');
      } catch {
        toast('Bağlantı kopyalanamadı.', 'error');
      }
    });
  });

  function openDriveUploadModal(preselectedFile = null) {
    openModal({
      title: 'Drive Klasörüne Yeni Dosya Yükle',
      bodyHtml: `
        <form id="modal-drive-upload">
          <div class="field">
            <label for="du-file">Dosya Seç *</label>
            <input id="du-file" class="input" type="file" ${preselectedFile ? '' : 'required'} />
            ${
              preselectedFile
                ? `<div class="field-hint">Bırakılan dosya hazır: <strong class="mono">${escapeHtml(
                    preselectedFile.name
                  )}</strong> (${escapeHtml(formatBytes(preselectedFile.size))})</div>`
                : `<div class="field-hint">Büyük dosyalar 3 MB parçalar halinde <strong>boyut sınırı olmadan</strong> yüklenir.</div>`
            }
          </div>
          <div class="field">
            <label for="du-basename">Özel Dosya Kök Adı (opsiyonel)</label>
            <input id="du-basename" class="input" placeholder="Örn: q2-butce-raporu" />
            <div class="field-hint">Kaydedilecek ad: <strong class="mono" id="du-preview">${
              preselectedFile ? escapeHtml(previewInitialFileName(preselectedFile.name, '')) : '—'
            }</strong></div>
          </div>
          <div class="field">
            <label for="du-note">Not / Açıklama</label>
            <input id="du-note" class="input" placeholder="İlk taslak yüklendi" />
          </div>
          <div id="du-progress-wrap" class="hidden" style="margin-bottom:14px;">
            <div class="toolbar" style="margin-bottom:4px;">
              <span style="font-size:12px; color:var(--text-muted);" id="du-progress-label">Yükleniyor… %0</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" id="du-progress-bar" style="width:0%;"></div>
            </div>
          </div>
          <div class="modal-foot">
            <button type="button" class="btn btn-secondary" data-modal-close>İptal</button>
            <button type="submit" class="btn btn-primary">Yükle</button>
          </div>
        </form>
      `,
      onBind(modalEl, close) {
        const fileInput = modalEl.querySelector('#du-file');
        const baseInput = modalEl.querySelector('#du-basename');
        const previewEl = modalEl.querySelector('#du-preview');
        const progressWrap = modalEl.querySelector('#du-progress-wrap');
        const progressBar = modalEl.querySelector('#du-progress-bar');
        const progressLabel = modalEl.querySelector('#du-progress-label');

        const activeFile = () => fileInput.files?.[0] || preselectedFile;
        const updatePreview = () => {
          const f = activeFile();
          previewEl.textContent = f ? previewInitialFileName(f.name, baseInput.value) : '—';
        };
        fileInput.addEventListener('change', updatePreview);
        baseInput.addEventListener('input', updatePreview);

        const form = modalEl.querySelector('#modal-drive-upload');
        form.addEventListener('submit', async (evt) => {
          evt.preventDefault();
          const f = activeFile();
          if (!f) return;
          const btn = form.querySelector('button[type="submit"]');
          btn.disabled = true;
          progressWrap.classList.remove('hidden');
          progressBar.style.width = '5%';
          progressLabel.textContent = `Yükleme başlatılıyor… (0 / ${formatBytes(f.size)})`;

          try {
            const { file } = await api.uploadDriveFileChunked({
              projectId: project.id,
              folderId,
              actorName: state.user?.name || '',
              file: f,
              baseName: baseInput.value.trim(),
              note: form.querySelector('#du-note').value.trim(),
              onProgress({ loaded, total, pct }) {
                progressBar.style.width = `${pct}%`;
                progressLabel.textContent = `Yükleniyor… %${pct} (${formatBytes(loaded)} / ${formatBytes(total)})`;
              },
            });
            close();
            toast(`"${file.name}" başarıyla yüklendi.`, 'success');
            await Promise.all([
              actions.loadDriveFiles(project.id, { refresh: true }),
              actions.loadProjectLogs(project.id, { silent: true }),
              actions.refreshDriveStatus(),
            ]);
          } catch (err) {
            btn.disabled = false;
            progressWrap.classList.add('hidden');
            toast(err.message, 'error');
            actions.loadProjectLogs(project.id, { silent: true });
            actions.refreshDriveStatus();
          }
        });
      },
    });
  }

  const dropzone = container.querySelector('#drive-dropzone');
  const dropInput = container.querySelector('#drive-drop-input');
  if (dropzone && dropInput) {
    dropzone.addEventListener('click', () => dropInput.click());
    dropzone.addEventListener('keydown', (evt) => {
      if (evt.key === 'Enter' || evt.key === ' ') {
        evt.preventDefault();
        dropInput.click();
      }
    });
    dropInput.addEventListener('change', () => {
      const f = dropInput.files?.[0];
      if (f) openDriveUploadModal(f);
      dropInput.value = '';
    });
    dropzone.addEventListener('dragover', (evt) => {
      evt.preventDefault();
      dropzone.classList.add('is-drag-over');
    });
    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('is-drag-over');
    });
    dropzone.addEventListener('drop', (evt) => {
      evt.preventDefault();
      dropzone.classList.remove('is-drag-over');
      const f = evt.dataTransfer?.files?.[0];
      if (f) openDriveUploadModal(f);
    });
  }

  const driveUploadBtn = container.querySelector('#btn-drive-upload');
  if (driveUploadBtn) {
    driveUploadBtn.addEventListener('click', () => openDriveUploadModal(null));
  }

  container.querySelectorAll('[data-update-file]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = state.driveFiles.find((f) => f.id === btn.dataset.updateFile);
      if (!target) return;

      openModal({
        title: 'Dosyayı Yeniden Adlandır / Güncelle',
        bodyHtml: `
          <form id="modal-drive-update">
            <div class="info-banner">
              Mevcut dosya: <strong class="mono">${escapeHtml(target.name)}</strong> (${escapeHtml(
                target.versionLabel
              )})
            </div>
            <div class="field">
              <label for="dup-name">Dosya Adı</label>
              <input id="dup-name" class="input mono" value="${escapeHtml(target.name)}" placeholder="yeni-dosya-adi_v1.pdf" />
            </div>
            <div class="field">
              <label for="dup-note">Not / Açıklama</label>
              <input id="dup-note" class="input" value="${escapeHtml(
                target.note || target.description || ''
              )}" placeholder="Revizyon özeti…" />
            </div>
            <div class="field">
              <label for="dup-file">Opsiyonel: Yeni İçerik Dosyası Yükle</label>
              <input id="dup-file" class="input" type="file" />
              <div class="field-hint">Dosya seçerseniz otomatik yeni versiyon önerilir: <strong class="mono" id="dup-preview">${escapeHtml(
                previewNextFileName(target.name)
              )}</strong></div>
            </div>
            <div class="field">
              <label for="dup-mode">İçerik Güncelleme Yöntemi (dosya seçildiyse)</label>
              <select id="dup-mode" class="select">
                <option value="in_place_version">Aynı dosyayı güncelle (ID korunur)</option>
                <option value="new_version_copy">Yeni versiyon kopyası oluştur</option>
              </select>
            </div>
            <div class="modal-foot">
              <button type="button" class="btn btn-secondary" data-modal-close>İptal</button>
              <button type="submit" class="btn btn-primary">Kaydet / Güncelle</button>
            </div>
          </form>
        `,
        onBind(modalEl, close) {
          const fileInput = modalEl.querySelector('#dup-file');
          const nameInput = modalEl.querySelector('#dup-name');
          const previewEl = modalEl.querySelector('#dup-preview');

          fileInput.addEventListener('change', () => {
            const f = fileInput.files?.[0];
            if (f) {
              const suggested = previewNextFileName(target.name, f.name);
              previewEl.textContent = suggested;
              nameInput.value = suggested;
            }
          });

          const form = modalEl.querySelector('#modal-drive-update');
          form.addEventListener('submit', async (evt) => {
            evt.preventDefault();
            const submitBtn = form.querySelector('button[type="submit"]');
            submitBtn.disabled = true;

            const newFile = fileInput.files?.[0];
            const newName = nameInput.value.trim();
            const newNote = form.querySelector('#dup-note').value.trim();

            try {
              let res;
              if (newFile) {
                const fd = new FormData();
                fd.append('projectId', project.id);
                fd.append('folderId', folderId);
                fd.append('actorName', state.user?.name || '');
                if (newName) fd.append('name', newName);
                fd.append('note', newNote);
                fd.append('updateMode', form.querySelector('#dup-mode').value);
                fd.append('file', newFile);
                res = await api.patchDriveFile(target.id, fd);
              } else {
                res = await api.patchDriveFile(target.id, {
                  projectId: project.id,
                  folderId,
                  actorName: state.user?.name || '',
                  name: newName,
                  note: newNote,
                });
              }
              close();
              toast(`"${res.file.name}" güncellendi.`, 'success');
              await Promise.all([
                actions.loadDriveFiles(project.id, { refresh: true }),
                actions.loadProjectLogs(project.id, { silent: true }),
                actions.refreshDriveStatus(),
              ]);
            } catch (err) {
              submitBtn.disabled = false;
              toast(err.message, 'error');
              actions.loadProjectLogs(project.id, { silent: true });
              actions.refreshDriveStatus();
            }
          });
        },
      });
    });
  });
}
