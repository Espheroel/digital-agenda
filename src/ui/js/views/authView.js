import { api } from '../api.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../utils.js';

const DEMO_ACCOUNTS = [
  { name: 'Ayşe Yılmaz', email: 'ayse@ekip.local', role: 'Proje Lideri', color: '#2563eb' },
  { name: 'Mehmet Demir', email: 'mehmet@ekip.local', role: 'Backend Dev', color: '#0d9488' },
  { name: 'Zeynep Kaya', email: 'zeynep@ekip.local', role: 'Tasarımcı', color: '#7c3aed' },
  { name: 'Can Öztürk', email: 'can@ekip.local', role: 'Pazarlama', color: '#d97706' },
];

export function renderAuthView(container, { onAuthenticated, seedDemoData = true }) {
  let mode = 'login';
  let errorMsg = '';

  function draw() {
    container.innerHTML = `
      <div class="auth-page">
        <section class="auth-hero">
          <div class="auth-brand">
            <div class="brand-mark">DA</div>
            <span>Dijital Ajanda &amp; Proje Takip</span>
          </div>
          <div>
            <h1>Ekibinizin tüm projeleri, fikirleri ve Drive dosyaları tek merkezde.</h1>
            <p>
              3-4 kişilik ekipler için gerçek zamanlı fikir havuzu, teslim tarihli görev ajandası ve
              yalnızca backend üzerinden çalışan güvenli Google Drive entegrasyonu.
            </p>
            <div class="auth-features">
              <div class="auth-feature"><strong>Canlı Fikir Havuzu:</strong> Ekip içi anlık SSE güncellemeleri, yorumlar ve durum akışı.</div>
              <div class="auth-feature"><strong>Güvenli Drive Proxy:</strong> OAuth 2.0 kimlik bilgileri ve tokenlar hiçbir zaman tarayıcıya iletilmez.</div>
              <div class="auth-feature"><strong>Tam İzlenebilirlik:</strong> Her dosya yükleme, güncelleme ve proje hareketi <code>activity_logs</code> tablosunda.</div>
            </div>
          </div>
          <div style="font-size:12px; color:rgba(241,245,249,0.7);">
            Modüler Mimari · auth-db · drive-service · ui
          </div>
        </section>

        <section class="auth-form-wrap">
          <div class="auth-card">
            <h2>${mode === 'login' ? 'Ekip Hesabına Giriş Yap' : 'Yeni Ekip Üyesi Kaydı'}</h2>
            <p class="subtitle">
              ${
                mode === 'login'
                  ? 'Projelerinize ve ortak Google Drive klasörlerine erişmek için giriş yapın.'
                  : 'Ekibe katılmak için hesap bilgilerinizi oluşturun.'
              }
            </p>

            <div class="auth-tabs">
              <button type="button" class="auth-tab ${mode === 'login' ? 'active' : ''}" data-auth-mode="login">Giriş Yap</button>
              <button type="button" class="auth-tab ${mode === 'register' ? 'active' : ''}" data-auth-mode="register">Kayıt Ol</button>
            </div>

            ${errorMsg ? `<div class="error-banner">${escapeHtml(errorMsg)}</div>` : ''}

            <form id="auth-form">
              ${
                mode === 'register'
                  ? `
                    <div class="field">
                      <label for="auth-name">Ad Soyad</label>
                      <input id="auth-name" class="input" type="text" required placeholder="Örn: Deniz Aydın" />
                    </div>
                    <div class="field">
                      <label for="auth-role">Rol</label>
                      <input id="auth-role" class="input" type="text" placeholder="Örn: Ürün Yöneticisi" value="Ekip Üyesi" />
                    </div>
                  `
                  : ''
              }
              <div class="field">
                <label for="auth-email">E-posta</label>
                <input id="auth-email" class="input" type="email" required placeholder="ayse@ekip.local" autocomplete="username" />
              </div>
              <div class="field">
                <label for="auth-password">Şifre</label>
                <div class="password-wrap">
                  <input id="auth-password" class="input" type="password" required minlength="6" placeholder="••••••••" autocomplete="current-password" />
                  <button type="button" class="password-toggle" id="btn-toggle-password" title="Şifreyi göster/gizle" aria-label="Şifreyi göster/gizle">
                    ${icon('eye', 16)}
                  </button>
                </div>
              </div>
              <button type="submit" class="btn btn-primary btn-block">
                ${mode === 'login' ? 'Giriş Yap' : 'Hesap Oluştur ve Başla'}
              </button>
            </form>

            ${
              mode === 'login' && seedDemoData !== false
                ? `
                  <div class="demo-accounts">
                    <div class="demo-accounts-title">Demo Ekip Hesapları (tıklayarak doldur · şifre: <code>ekip1234</code>)</div>
                    <div class="demo-grid">
                      ${DEMO_ACCOUNTS.map(
                        (acc) => `
                          <button type="button" class="demo-btn" data-demo-email="${escapeHtml(acc.email)}">
                            <span class="avatar avatar-sm" style="background:${acc.color}">${escapeHtml(
                              acc.name
                                .split(' ')
                                .map((p) => p[0])
                                .join('')
                            )}</span>
                            <span>
                              <strong>${escapeHtml(acc.name.split(' ')[0])}</strong>
                              <small>${escapeHtml(acc.role)}</small>
                            </span>
                          </button>
                        `
                      ).join('')}
                    </div>
                  </div>
                `
                : ''
            }
          </div>
        </section>
      </div>
    `;

    container.querySelectorAll('[data-auth-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        mode = btn.dataset.authMode;
        errorMsg = '';
        draw();
      });
    });

    container.querySelectorAll('[data-demo-email]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const emailInput = container.querySelector('#auth-email');
        const passInput = container.querySelector('#auth-password');
        if (emailInput) emailInput.value = btn.dataset.demoEmail;
        if (passInput) passInput.value = 'ekip1234';
      });
    });

    const pwdToggle = container.querySelector('#btn-toggle-password');
    const pwdInput = container.querySelector('#auth-password');
    if (pwdToggle && pwdInput) {
      pwdToggle.addEventListener('click', () => {
        const showing = pwdInput.type === 'text';
        pwdInput.type = showing ? 'password' : 'text';
        pwdToggle.innerHTML = showing ? icon('eye', 16) : icon('eyeOff', 16);
      });
    }

    const form = container.querySelector('#auth-form');
    form.addEventListener('submit', async (evt) => {
      evt.preventDefault();
      const submitBtn = form.querySelector('button[type="submit"]');
      submitBtn.disabled = true;
      errorMsg = '';

      try {
        const email = container.querySelector('#auth-email').value.trim();
        const password = container.querySelector('#auth-password').value;

        let res;
        if (mode === 'login') {
          res = await api.login({ email, password });
        } else {
          const name = container.querySelector('#auth-name').value.trim();
          const role = container.querySelector('#auth-role').value.trim() || 'Ekip Üyesi';
          res = await api.register({ name, email, password, role });
        }
        onAuthenticated(res.user, res.config);
      } catch (err) {
        errorMsg = err.message || 'İşlem başarısız.';
        draw();
      }
    });
  }

  draw();
}
