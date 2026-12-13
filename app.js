// =============================================================
//  NOFY TANTERAKA — application (phase 2)
//  Accueil, catalogue, fiches formations, tarifs, inscription,
//  connexion, mot de passe oublié, espace membre.
// =============================================================
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const cfg = window.NOFY_CONFIG || {};
const initialHash = location.hash; // lu avant que Supabase ne nettoie l'adresse
const $main = document.getElementById('main');
const $account = document.getElementById('account-slot');
const configured = cfg.supabaseUrl && !cfg.supabaseUrl.startsWith('COLLE') && cfg.supabaseKey && !cfg.supabaseKey.startsWith('COLLE');
const sb = configured ? createClient(cfg.supabaseUrl, cfg.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }) : null;

// ---------- utilitaires ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ar = (n) => (n == null ? '—' : new Intl.NumberFormat('fr-FR').format(n).replace(/ | /g, ' ') + ' Ar');
const LEVELS = { mini: 'Mini-formation', standard: 'Formation standard', approfondie: 'Formation approfondie' };
const roman = (i) => ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'][i] || String(i + 1);
const duration = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ' ' + String(m % 60).padStart(2, '0') : ''}`);
const safeUrl = (u) => (/^https:\/\//i.test(u || '') ? u : null);

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 3800);
}

function frenchError(e) {
  const m = (e && (e.message || e.error_description)) || String(e || '');
  if (/Invalid login credentials/i.test(m)) return 'E-mail ou mot de passe incorrect.';
  if (/already registered|already been registered/i.test(m)) return 'Un compte existe déjà avec cet e-mail. Connecte-toi.';
  if (/Email not confirmed/i.test(m)) return 'Confirme d’abord ton adresse e-mail grâce au lien reçu.';
  if (/Password should be|weak/i.test(m)) return 'Mot de passe trop faible : 8 caractères minimum, avec lettres et chiffres.';
  if (/rate limit|too many/i.test(m)) return 'Trop de tentatives. Réessaie dans quelques minutes.';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Connexion Internet instable. Vérifie ton réseau et réessaie.';
  if (/same.*password|different from the old/i.test(m)) return 'Le nouveau mot de passe doit être différent de l’ancien.';
  return m || 'Une erreur est survenue. Réessaie.';
}

// ---------- session ----------
let session = null;
let profile = null;

function deviceId() {
  let id = null;
  try { id = localStorage.getItem('nofy_device'); } catch (_) {}
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
    try { localStorage.setItem('nofy_device', id); } catch (_) {}
  }
  return id;
}
function deviceLabel() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone'; if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android'; if (/Mac/.test(ua)) return 'Mac'; if (/Windows/.test(ua)) return 'Windows';
  return 'Navigateur';
}

async function loadProfile() {
  profile = null;
  if (!session) return;
  const { data } = await sb.from('profiles').select('id, full_name, phone, role, is_blocked, language').eq('id', session.user.id).maybeSingle();
  profile = data;
}

// Limite du nombre d'appareils par compte (réglée dans la base)
async function checkDevice() {
  if (!session) return true;
  const { data, error } = await sb.rpc('register_device', { p_device_id: deviceId(), p_label: deviceLabel() });
  if (error) return true; // en cas de coupure réseau, on n'éjecte pas la personne
  if (data === false) {
    await sb.auth.signOut();
    session = null; profile = null;
    toast('Ce compte est déjà utilisé sur le nombre maximal d’appareils. Contacte l’assistance.');
    return false;
  }
  return true;
}

function renderAccount() {
  if (session) {
    $account.innerHTML = `<a class="btn small ghost" href="#/espace">Mon espace</a>`;
  } else {
    $account.innerHTML = `<a class="btn small ghost" href="#/connexion">Connexion</a>`;
  }
}

// ---------- données ----------
const cache = {};
async function getUniverses() {
  if (cache.universes) return cache.universes;
  const { data, error } = await sb.from('universes').select('id, slug, name, tagline_fr, image_url, position').order('position');
  if (error) throw error;
  return (cache.universes = data);
}
async function getPricing() {
  if (cache.pricing) return cache.pricing;
  const [tiers, plans] = await Promise.all([
    sb.from('price_tiers').select('level, price_ar'),
    sb.from('plans').select('code, name_fr, price_ar, duration_days').eq('is_active', true).order('price_ar'),
  ]);
  if (tiers.error) throw tiers.error;
  if (plans.error) throw plans.error;
  const t = {}; tiers.data.forEach((r) => (t[r.level] = r.price_ar));
  return (cache.pricing = { tiers: t, plans: plans.data });
}
async function getSiteContent() {
  if (cache.site) return cache.site;
  const { data } = await sb.from('site_content').select('key, value_fr, image_url');
  const m = {}; (data || []).forEach((r) => (m[r.key] = r));
  return (cache.site = m);
}
async function getCourses(universeId) {
  let q = sb.from('courses').select('id, slug, title_fr, summary_fr, level, price_override_ar, in_subscription, cover_url, universe_id').eq('status', 'publiee').order('created_at');
  if (universeId) q = q.eq('universe_id', universeId);
  const { data, error } = await q;
  if (error) throw error;
  return data;
}
const priceOf = (c, pricing) => (c.price_override_ar ?? pricing.tiers[c.level]);

// ---------- vues ----------
const footer = () => `
<div class="wrap"><footer class="footer">
  <span>© ${new Date().getFullYear()} NOFY TANTERAKA — L’académie des ambitions</span>
  <span class="serif italic" style="font-size:16px;letter-spacing:0">Ny nofinao, ny hoavinao.</span>
</footer></div>`;

function universeCard(u, i) {
  const img = safeUrl(u.image_url);
  return `<a class="uni reveal" href="#/univers/${esc(u.slug)}">
    <div class="uni-visual">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : `<span class="num" aria-hidden="true">${roman(i)}</span>`}</div>
    <span class="eyebrow">Univers ${roman(i)}</span>
    <span class="uni-name">${esc(u.name)}</span>
    <span class="uni-tag">${esc(u.tagline_fr)}</span>
  </a>`;
}

async function viewHome() {
  const [site, universes] = await Promise.all([getSiteContent(), getUniverses()]);
  const t = (k, d) => (site[k] && site[k].value_fr) || d;
  const heroImg = safeUrl(site.accueil_photo && site.accueil_photo.image_url);
  return `
  <section class="wrap hero">
    <div class="hero-text">
      <span class="eyebrow reveal">${esc(t('signature', 'L’académie des ambitions'))}</span>
      <h1 class="h-xl reveal d1">${esc(t('phrase_principale', 'L’avenir commence avec toi.'))}</h1>
      <p class="hero-slogan reveal d2">${esc(t('slogan', 'Ny nofinao, ny hoavinao.'))}</p>
      <p class="hero-intro reveal d2">${esc(t('accueil_intro', ''))}</p>
      <div class="actions reveal d3">
        <a class="btn" href="${session ? '#/catalogue' : '#/inscription'}">${session ? 'Voir les formations' : 'Commencer mon parcours'}</a>
        <a class="btn ghost" href="#/catalogue">Découvrir</a>
      </div>
    </div>
    <div class="hero-visual reveal d2">
      ${heroImg ? `<img src="${esc(heroImg)}" alt="">` : `
        <span class="big" aria-hidden="true">NOFY</span>
        <span class="small" aria-hidden="true">TANTERAKA</span>
        <span class="line" aria-hidden="true"></span>
        <span class="serif italic" style="font-size:22px">L’académie des ambitions</span>`}
    </div>
  </section>
  <section class="section dark"><div class="wrap manifesto">
    <span class="eyebrow" style="color:var(--lin)">Manifeste</span>
    <p class="quote">« Nous ne formons pas des élèves. Nous accompagnons des femmes et des hommes qui ont décidé de réaliser leurs rêves. »</p>
    <span class="rule"></span>
    <span class="serif italic" style="font-size:22px;color:var(--lin)">Ny nofinao, ny hoavinao.</span>
  </div></section>
  <section class="section"><div class="wrap">
    <div class="section-head"><h2 class="h-l">Six univers</h2><a class="link" href="#/catalogue">Toutes les formations →</a></div>
    <div class="grid">${universes.map(universeCard).join('')}</div>
  </div></section>
  <section class="section lin"><div class="wrap" style="display:grid;gap:48px">
    <div style="display:flex;flex-direction:column;gap:16px;max-width:520px">
      <span class="eyebrow" style="color:var(--olive)">La méthode</span>
      <h2 class="h-l">Une expérience, pas un catalogue.</h2>
    </div>
    <div class="steps">
      <div class="step"><span class="n">01</span><span class="t">Apprendre</span><span>Cours, vidéos, audios et supports PDF pensés pour le téléphone.</span></div>
      <div class="step"><span class="n">02</span><span class="t">Pratiquer</span><span>Exercices concrets et quiz corrigés, avec des exemples de Madagascar.</span></div>
      <div class="step"><span class="n">03</span><span class="t">Progresser</span><span>Une communauté et une assistance pour avancer sans rester seul.</span></div>
      <div class="step"><span class="n">04</span><span class="t">Être certifié</span><span>Une attestation NOFY TANTERAKA après l’évaluation finale réussie.</span></div>
    </div>
  </div></section>
  <section class="section dark"><div class="wrap manifesto">
    <span class="serif" style="font-weight:300;font-size:clamp(72px,14vw,140px);line-height:.9;letter-spacing:.06em">NOFY</span>
    <span style="font-size:12px;font-weight:500;letter-spacing:.7em;padding-left:.7em;color:var(--lin)">TANTERAKA</span>
    <p class="serif italic" style="font-size:30px">L’avenir commence avec toi.</p>
    <a class="btn light" href="${session ? '#/catalogue' : '#/inscription'}">Rejoindre l’académie</a>
  </div></section>
  ${footer()}`;
}

async function viewCatalogue(slug) {
  const [universes, pricing] = await Promise.all([getUniverses(), getPricing()]);
  const current = slug ? universes.find((u) => u.slug === slug) : null;
  if (slug && !current) return viewNotFound();
  const courses = await getCourses(current && current.id);
  const byU = {}; courses.forEach((c) => (byU[c.universe_id] = byU[c.universe_id] || []).push(c));
  const chips = `<nav class="chips" aria-label="Univers">
    <a class="chip" href="#/catalogue" ${!current ? 'aria-current="page"' : ''}>Tous</a>
    ${universes.map((u) => `<a class="chip" href="#/univers/${esc(u.slug)}" ${current && current.id === u.id ? 'aria-current="page"' : ''}>${esc(u.name.replace('NOFY ', ''))}</a>`).join('')}
  </nav>`;
  const list = (cs) => cs.length
    ? `<div class="course-list">${cs.map((c) => `
        <a class="course" href="#/formation/${esc(c.slug)}">
          <span class="t">${esc(c.title_fr)}</span><span class="p">${ar(priceOf(c, pricing))}</span>
          <span class="m">${esc(LEVELS[c.level])}${c.in_subscription ? ' · incluse dans l’abonnement' : ''}</span>
        </a>`).join('')}</div>`
    : `<div class="empty"><span class="serif">Formations en préparation.</span><span class="muted" style="font-size:14px">Les premières formations de cet univers arrivent bientôt.</span></div>`;
  const shown = current ? [current] : universes;
  return `
  <section class="wrap" style="padding-top:48px">
    <span class="eyebrow">${current ? 'Univers' : 'Catalogue'}</span>
    <h1 class="h-l reveal" style="margin:14px 0 10px">${current ? esc(current.name) : 'Les formations'}</h1>
    <p class="muted" style="margin-bottom:32px;max-width:560px">${current ? esc(current.tagline_fr) : 'Six univers pour bâtir ton avenir, à ton rythme, depuis ton téléphone.'}</p>
    ${chips}
  </section>
  <section class="wrap" style="padding-bottom:88px;display:flex;flex-direction:column;gap:56px">
    ${shown.map((u) => `<div>
      ${current ? '' : `<div class="section-head" style="margin-bottom:8px"><h2 class="h-m">${esc(u.name)}</h2><a class="link" href="#/univers/${esc(u.slug)}">Voir l’univers →</a></div>`}
      ${list(byU[u.id] || [])}
    </div>`).join('')}
  </section>
  ${footer()}`;
}

async function viewPricing() {
  const pricing = await getPricing();
  const monthly = pricing.plans.find((p) => p.code === 'mensuel');
  return `
  <section class="wrap" style="padding-top:48px;padding-bottom:88px;display:flex;flex-direction:column;gap:40px">
    <div style="display:flex;flex-direction:column;gap:14px;max-width:600px">
      <span class="eyebrow">Tarifs</span>
      <h1 class="h-l reveal">Investir en soi, simplement.</h1>
      <p class="muted">Paiement par MVola, Orange Money ou Airtel Money.</p>
    </div>
    <div>
      <h2 class="h-m" style="margin-bottom:18px">Abonnements</h2>
      <div class="prices">${pricing.plans.map((p) => `
        <div class="price ${p.code === 'annuel' ? 'feature' : ''}">
          <span class="label">${esc(p.name_fr)}</span>
          <span class="amount">${ar(p.price_ar)}</span>
          <span class="per muted">${p.duration_days >= 365 ? 'par an' : 'par mois'}${p.code === 'annuel' && monthly ? ` · soit ${ar(Math.round(p.price_ar / 12))} par mois` : ''}</span>
          <span style="font-size:14px">Accès à toutes les formations incluses dans l’abonnement.</span>
        </div>`).join('')}</div>
    </div>
    <div>
      <h2 class="h-m" style="margin-bottom:18px">Formations à l’unité</h2>
      <div class="prices">${['mini', 'standard', 'approfondie'].map((l) => `
        <div class="price"><span class="label">${LEVELS[l]}</span><span class="amount">${ar(pricing.tiers[l])}</span><span class="per muted">accès à vie à la formation</span></div>`).join('')}</div>
    </div>
    <p class="note">Le paiement en ligne sera ouvert très prochainement. En attendant, les tarifs sont donnés à titre d’information.</p>
  </section>
  ${footer()}`;
}

async function viewCourse(slug) {
  const pricing = await getPricing();
  const { data: c, error } = await sb.from('courses')
    .select('id, slug, title_fr, summary_fr, level, price_override_ar, in_subscription, cover_url, universe_id, universes(name, slug), modules(id, position, title_fr, lessons(id, position, title_fr, duration_min, is_preview))')
    .eq('slug', slug).maybeSingle();
  if (error) throw error;
  if (!c) return viewNotFound();
  const modules = (c.modules || []).sort((a, b) => a.position - b.position);
  modules.forEach((m) => (m.lessons || []).sort((a, b) => a.position - b.position));
  const nbLessons = modules.reduce((s, m) => s + (m.lessons || []).length, 0);
  const minutes = modules.reduce((s, m) => s + (m.lessons || []).reduce((t, l) => t + (l.duration_min || 0), 0), 0);

  let access = false;
  if (session) {
    const [{ data: enr }, { data: sub }] = await Promise.all([
      sb.from('enrollments').select('course_id').eq('user_id', session.user.id).eq('course_id', c.id).maybeSingle(),
      sb.from('subscriptions').select('ends_at').eq('user_id', session.user.id).gt('ends_at', new Date().toISOString()).lte('starts_at', new Date().toISOString()).limit(1),
    ]);
    access = !!enr || (c.in_subscription && sub && sub.length > 0);
  }
  const monthly = pricing.plans.find((p) => p.code === 'mensuel');
  const buyBox = access
    ? `<div class="buy"><span class="label">Ta formation</span><span class="serif" style="font-size:26px;line-height:1.15">Tu as accès à cette formation.</span>
        <button class="btn full" disabled>Lecteur de cours — bientôt</button>
        <span class="muted" style="font-size:13px">Le lecteur de cours (vidéos, audios, PDF, quiz) arrive à la prochaine étape.</span></div>`
    : `<div class="buy"><span class="label">${esc(LEVELS[c.level])}</span><span class="amount">${ar(priceOf(c, pricing))}</span>
        <span style="font-size:14px">Accès à vie à la formation.</span>
        ${c.in_subscription && monthly ? `<span class="muted" style="font-size:13px">Ou incluse dans l’abonnement à ${ar(monthly.price_ar)} par mois.</span>` : ''}
        <button class="btn full" disabled>Acheter — bientôt disponible</button>
        <span class="muted" style="font-size:13px">Le paiement MVola, Orange Money et Airtel Money sera ouvert très prochainement.</span>
        ${session ? '' : `<a class="link" style="align-self:flex-start" href="#/inscription">Créer mon compte</a>`}</div>`;
  const cover = safeUrl(c.cover_url);
  return `
  <div class="wrap">
    <section class="course-head">
      <a class="eyebrow" style="text-decoration:none" href="#/univers/${esc(c.universes.slug)}">${esc(c.universes.name)}</a>
      <h1 class="h-l reveal">${esc(c.title_fr)}</h1>
      <p class="muted">${nbLessons} leçon${nbLessons > 1 ? 's' : ''}${minutes ? ` · ${duration(minutes)} de contenu` : ''}</p>
      ${c.summary_fr ? `<p style="max-width:620px">${esc(c.summary_fr)}</p>` : ''}
    </section>
    ${cover ? `<img src="${esc(cover)}" alt="" style="width:100%;aspect-ratio:16/7;object-fit:cover;margin-bottom:48px">` : ''}
    <div class="layout">
      <div>
        <h2 class="h-m" style="margin-bottom:20px">Programme</h2>
        ${modules.length ? modules.map((m, i) => `
          <div class="module"><span class="eyebrow">Module ${i + 1}</span><h3>${esc(m.title_fr)}</h3>
            ${(m.lessons || []).map((l) => `<div class="lesson"><span>${esc(l.title_fr)}</span>${l.is_preview ? '<span class="tag">Aperçu offert</span>' : l.duration_min ? `<span class="muted">${l.duration_min} min</span>` : ''}</div>`).join('')}
          </div>`).join('') : '<p class="muted">Programme en cours de finalisation.</p>'}
      </div>
      <aside>${buyBox}</aside>
    </div>
  </div>
  ${footer()}`;
}

function viewLogin() {
  if (session) { location.hash = '#/espace'; return ''; }
  return `
  <section class="wrap"><div class="auth">
    <div style="display:flex;flex-direction:column;gap:12px"><span class="eyebrow">Connexion</span><h1 class="h-l reveal">Bon retour.</h1></div>
    <form class="form" id="f-login" novalidate>
      <div class="field"><label for="l-email">E-mail</label><input id="l-email" name="email" type="email" autocomplete="email" inputmode="email" required></div>
      <div class="field"><label for="l-pass">Mot de passe</label><input id="l-pass" name="password" type="password" autocomplete="current-password" required></div>
      <div id="l-msg"></div>
      <button class="btn full" type="submit">Se connecter</button>
    </form>
    <a class="link" style="align-self:center" href="#/mot-de-passe">Mot de passe oublié ?</a>
    <p class="switch">Pas encore de compte ? <a href="#/inscription">Créer mon compte</a></p>
  </div></section>`;
}

function viewSignup() {
  if (session) { location.hash = '#/espace'; return ''; }
  return `
  <section class="wrap"><div class="auth">
    <div style="display:flex;flex-direction:column;gap:12px"><span class="eyebrow">Inscription</span><h1 class="h-l reveal">L’avenir commence avec toi.</h1></div>
    <form class="form" id="f-signup" novalidate>
      <div class="field"><label for="s-name">Prénom et nom</label><input id="s-name" name="full_name" autocomplete="name" required></div>
      <div class="field"><label for="s-phone">Téléphone</label><input id="s-phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" placeholder="034 00 000 00" required><span class="hint">Le numéro utilisé pour tes paiements Mobile Money.</span></div>
      <div class="field"><label for="s-email">E-mail</label><input id="s-email" name="email" type="email" autocomplete="email" inputmode="email" required></div>
      <div class="field"><label for="s-pass">Mot de passe</label><input id="s-pass" name="password" type="password" autocomplete="new-password" minlength="8" required><span class="hint">8 caractères minimum, avec des lettres et des chiffres.</span></div>
      <div id="s-msg"></div>
      <button class="btn full" type="submit">Créer mon compte</button>
    </form>
    <p class="switch">Déjà membre ? <a href="#/connexion">Se connecter</a></p>
  </div></section>`;
}

function viewForgot() {
  return `
  <section class="wrap"><div class="auth">
    <div style="display:flex;flex-direction:column;gap:12px"><span class="eyebrow">Mot de passe oublié</span><h1 class="h-l reveal">Pas d’inquiétude.</h1>
    <p class="muted">Indique ton e-mail : tu recevras un lien pour choisir un nouveau mot de passe.</p></div>
    <form class="form" id="f-forgot" novalidate>
      <div class="field"><label for="f-email">E-mail</label><input id="f-email" name="email" type="email" autocomplete="email" inputmode="email" required></div>
      <div id="f-msg"></div>
      <button class="btn full" type="submit">Recevoir le lien</button>
    </form>
    <p class="switch"><a href="#/connexion">Retour à la connexion</a></p>
  </div></section>`;
}

function viewNewPassword() {
  if (!session) return `<section class="wrap"><div class="auth"><h1 class="h-l">Lien expiré.</h1><p class="muted">Demande un nouveau lien de réinitialisation.</p><a class="btn" href="#/mot-de-passe">Recommencer</a></div></section>`;
  return `
  <section class="wrap"><div class="auth">
    <div style="display:flex;flex-direction:column;gap:12px"><span class="eyebrow">Nouveau mot de passe</span><h1 class="h-l reveal">Choisis-le bien.</h1></div>
    <form class="form" id="f-newpass" novalidate>
      <div class="field"><label for="n-pass">Nouveau mot de passe</label><input id="n-pass" name="password" type="password" autocomplete="new-password" minlength="8" required><span class="hint">8 caractères minimum, avec des lettres et des chiffres.</span></div>
      <div id="n-msg"></div>
      <button class="btn full" type="submit">Enregistrer</button>
    </form>
  </div></section>`;
}

async function viewMember() {
  if (!session) { location.hash = '#/connexion'; return ''; }
  if (!profile) await loadProfile();
  const now = new Date().toISOString();
  const uid = session.user.id;
  const [enr, subs, certs, notifs, pays] = await Promise.all([
    sb.from('enrollments').select('course_id, courses(slug, title_fr)').eq('user_id', uid).order('created_at', { ascending: false }),
    sb.from('subscriptions').select('ends_at, plans(name_fr)').eq('user_id', uid).gt('ends_at', now).order('ends_at', { ascending: false }).limit(1),
    sb.from('certificates').select('id', { count: 'exact', head: true }).eq('user_id', uid),
    sb.from('notifications').select('id, title, body, created_at, read_at').eq('user_id', uid).order('created_at', { ascending: false }).limit(5),
    sb.from('payments').select('id', { count: 'exact', head: true }).eq('user_id', uid),
  ]);
  const courses = enr.data || [];
  const sub = subs.data && subs.data[0];
  const first = ((profile && profile.full_name) || '').trim().split(/\s+/)[0] || 'à toi';
  const isAdmin = profile && (profile.role === 'admin' || profile.role === 'super_admin');
  const date = (d) => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  return `
  <section class="wrap" style="padding-bottom:88px">
    <div class="member-head">
      <span class="eyebrow">${esc(new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }))}</span>
      <h1 class="h-l reveal">Bonjour, ${esc(first)}.</h1>
      <span class="serif italic muted" style="font-size:20px">L’avenir commence avec toi.</span>
      ${isAdmin ? `<span class="tag" style="align-self:flex-start;margin-top:8px">${profile.role === 'super_admin' ? 'Super administratrice' : 'Administrateur'}</span>` : ''}
    </div>
    <div class="stats">
      <div class="stat"><span class="v">${courses.length}</span><span class="k">formation${courses.length > 1 ? 's' : ''}</span></div>
      <div class="stat"><span class="v">${certs.count || 0}</span><span class="k">attestation${(certs.count || 0) > 1 ? 's' : ''}</span></div>
      <div class="stat"><span class="v">${pays.count || 0}</span><span class="k">paiement${(pays.count || 0) > 1 ? 's' : ''}</span></div>
    </div>
    <div class="block">
      <h2>Mes formations</h2>
      ${courses.length ? `<div class="course-list">${courses.map((e) => `<a class="course" href="#/formation/${esc(e.courses.slug)}"><span class="t">${esc(e.courses.title_fr)}</span><span class="p">→</span></a>`).join('')}</div>`
        : `<div class="empty"><span class="serif">Ton parcours commence ici.</span><span class="muted" style="font-size:14px">Tu n’as pas encore de formation.</span><a class="btn ghost" style="align-self:flex-start;margin-top:8px" href="#/catalogue">Découvrir les formations</a></div>`}
    </div>
    <div class="block">
      <h2>Abonnement</h2>
      <p>${sub ? `${esc(sub.plans.name_fr)} — actif jusqu’au ${esc(date(sub.ends_at))}.` : 'Aucun abonnement actif.'}</p>
    </div>
    <div class="block">
      <h2>Notifications</h2>
      ${(notifs.data || []).length ? `<div class="course-list">${notifs.data.map((n) => `<div class="course" style="cursor:default"><span class="t" style="font-size:20px">${esc(n.title)}</span><span class="p muted" style="font-size:12px">${esc(date(n.created_at))}</span><span class="m">${esc(n.body)}</span></div>`).join('')}</div>`
        : '<p class="muted">Aucune notification pour le moment.</p>'}
    </div>
    ${isAdmin ? `<div class="block">
      <h2>Administration</h2>
      <a class="btn" href="#/admin/photos">Photos du site</a>
    </div>` : ''}
    <div class="block">
      <h2>Mon compte</h2>
      <p>${esc(profile && profile.full_name)}<br><span class="muted">${esc(session.user.email)}${profile && profile.phone ? ' · ' + esc(profile.phone) : ''}</span></p>
      <button class="btn ghost" id="b-logout" style="margin-top:20px">Se déconnecter</button>
    </div>
  </section>`;
}

function viewNotFound() {
  return `<section class="wrap"><div class="auth"><span class="eyebrow">Page introuvable</span><h1 class="h-l">Cette page n’existe pas.</h1><a class="btn" href="#/">Retour à l’accueil</a></div></section>`;
}

function viewSetup() {
  return `<section class="wrap"><div class="auth">
    <span class="eyebrow">Configuration</span>
    <h1 class="h-l">Presque prêt.</h1>
    <p>Ouvre le fichier <strong>config.js</strong> et colle l’adresse de ton projet Supabase et ta clé publique.</p>
  </div></section>`;
}


// ---------- espace admin : photos du site ----------
const isAdmin = () => profile && (profile.role === 'admin' || profile.role === 'super_admin') && !profile.is_blocked;

// Réduit la photo (1400 px max, JPEG) pour un chargement rapide sur réseau lent
async function compressImage(file, max = 1400, quality = 0.82) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Cette image ne peut pas être lue. Essaie une photo JPEG ou PNG.')); i.src = url; });
    const r = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * r); c.height = Math.round(img.naturalHeight * r);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob(res, 'image/jpeg', quality));
  } finally { URL.revokeObjectURL(url); }
}

const PHOTO_SLOTS = [
  { slot: 'accueil', label: 'Accueil', hint: 'Grande image de la page d’accueil' },
  { slot: 'business', label: 'NOFY BUSINESS' }, { slot: 'mindset', label: 'NOFY MINDSET' },
  { slot: 'freelance', label: 'NOFY FREELANCE' }, { slot: 'creator', label: 'NOFY CREATOR' },
  { slot: 'digital', label: 'NOFY DIGITAL' }, { slot: 'finance', label: 'NOFY FINANCE' },
];

async function viewAdminPhotos() {
  if (!session) { location.hash = '#/connexion'; return ''; }
  if (!profile) await loadProfile();
  if (!isAdmin()) return viewNotFound();
  const [{ data: unis }, { data: hero }] = await Promise.all([
    sb.from('universes').select('slug, image_url'),
    sb.from('site_content').select('image_url').eq('key', 'accueil_photo').maybeSingle(),
  ]);
  const current = { accueil: hero && hero.image_url };
  (unis || []).forEach((u) => (current[u.slug] = u.image_url));
  return `
  <section class="wrap" style="padding-top:48px;padding-bottom:88px">
    <a class="link" href="#/espace">← Mon espace</a>
    <h1 class="h-l reveal" style="margin:24px 0 10px">Photos du site</h1>
    <p class="muted" style="max-width:560px;margin-bottom:36px">Appuie sur « Choisir une photo » et prends une image dans ta galerie. Elle est allégée automatiquement, puis elle apparaît tout de suite sur le site. Format conseillé : vertical.</p>
    <div class="grid">${PHOTO_SLOTS.map((p, i) => {
      const img = safeUrl(current[p.slot]);
      return `<div class="uni">
        <div class="uni-visual">${img ? `<img src="${esc(img)}" alt="">` : `<span class="num" aria-hidden="true">${i === 0 ? 'N' : roman(i - 1)}</span>`}</div>
        <span class="uni-name">${esc(p.label)}</span>
        ${p.hint ? `<span class="muted" style="font-size:13px">${esc(p.hint)}</span>` : ''}
        <label class="btn" style="cursor:pointer">Choisir une photo<input type="file" accept="image/*" data-slot="${p.slot}" style="position:absolute;width:1px;height:1px;opacity:0"></label>
        ${img ? `<button class="btn ghost small" data-remove="${p.slot}">Retirer la photo</button>` : ''}
      </div>`;
    }).join('')}</div>
  </section>`;
}

async function savePhoto(slot, url) {
  if (slot === 'accueil') return sb.from('site_content').upsert({ key: 'accueil_photo', image_url: url, updated_at: new Date().toISOString() });
  return sb.from('universes').update({ image_url: url }).eq('slug', slot);
}

function bindAdminPhotos() {
  document.querySelectorAll('input[data-slot]').forEach((input) => input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    const slot = input.dataset.slot;
    const label = input.closest('label');
    label.firstChild.textContent = 'Envoi en cours…';
    try {
      const blob = await compressImage(file);
      const path = `${slot}-${Date.now()}.jpg`;
      const up = await sb.storage.from('site-images').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
      if (up.error) throw up.error;
      const url = sb.storage.from('site-images').getPublicUrl(path).data.publicUrl;
      const { error } = await savePhoto(slot, url);
      if (error) throw error;
      delete cache.universes; delete cache.site;
      toast('Photo mise à jour sur le site.');
      router();
    } catch (e) {
      label.firstChild.textContent = 'Choisir une photo';
      toast('Échec de l’envoi : ' + frenchError(e));
    }
  }));
  document.querySelectorAll('button[data-remove]').forEach((b) => b.addEventListener('click', async () => {
    const { error } = await savePhoto(b.dataset.remove, null);
    if (error) return toast(frenchError(error));
    delete cache.universes; delete cache.site;
    toast('Photo retirée.');
    router();
  }));
}

// ---------- formulaires ----------
function msg(id, html, cls = 'error') { const el = document.getElementById(id); if (el) el.innerHTML = html ? `<div class="${cls}">${html}</div>` : ''; }
function busy(form, on) { const b = form.querySelector('button[type=submit]'); if (b) { b.disabled = on; b.dataset.label = b.dataset.label || b.textContent; b.textContent = on ? 'Un instant…' : b.dataset.label; } }
const strongEnough = (p) => p.length >= 8 && /[A-Za-zÀ-ÿ]/.test(p) && /\d/.test(p);
const normPhone = (p) => p.replace(/[\s.\-]/g, '');
const validPhone = (p) => /^(\+261|0)3[2-9]\d{7}$/.test(normPhone(p));
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const homeUrl = () => location.origin + location.pathname;

function bindForms() {
  const fl = document.getElementById('f-login');
  if (fl) fl.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const email = fl.email.value.trim(), password = fl.password.value;
    if (!validEmail(email) || !password) return msg('l-msg', 'Indique ton e-mail et ton mot de passe.');
    busy(fl, true); msg('l-msg', '');
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) { busy(fl, false); return msg('l-msg', esc(frenchError(error))); }
    session = (await sb.auth.getSession()).data.session;
    await loadProfile();
    const ok = await checkDevice();
    busy(fl, false);
    renderAccount();
    if (!ok) return msg('l-msg', 'Ce compte est déjà utilisé sur le nombre maximal d’appareils. Contacte l’assistance.');
    location.hash = '#/espace';
  });

  const fs = document.getElementById('f-signup');
  if (fs) fs.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const full_name = fs.full_name.value.trim(), phone = fs.phone.value.trim(), email = fs.email.value.trim(), password = fs.password.value;
    if (full_name.length < 2) return msg('s-msg', 'Indique ton prénom et ton nom.');
    if (!validPhone(phone)) return msg('s-msg', 'Numéro malgache invalide. Exemple : 034 00 000 00.');
    if (!validEmail(email)) return msg('s-msg', 'Adresse e-mail invalide.');
    if (!strongEnough(password)) return msg('s-msg', 'Mot de passe trop faible : 8 caractères minimum, avec des lettres et des chiffres.');
    busy(fs, true); msg('s-msg', '');
    const { data, error } = await sb.auth.signUp({ email, password, options: { data: { full_name, phone: normPhone(phone) }, emailRedirectTo: homeUrl() } });
    busy(fs, false);
    if (error) return msg('s-msg', esc(frenchError(error)));
    if (data.session) { location.hash = '#/espace'; return; }
    fs.reset();
    msg('s-msg', `<strong>Bienvenue !</strong> Un e-mail de confirmation t’a été envoyé à ${esc(email)}. Ouvre-le et appuie sur le lien pour activer ton compte.`, 'success');
  });

  const ff = document.getElementById('f-forgot');
  if (ff) ff.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const email = ff.email.value.trim();
    if (!validEmail(email)) return msg('f-msg', 'Adresse e-mail invalide.');
    busy(ff, true);
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: homeUrl() });
    busy(ff, false);
    if (error) return msg('f-msg', esc(frenchError(error)));
    msg('f-msg', 'Si un compte existe avec cette adresse, un lien vient d’être envoyé. Pense à regarder dans les courriers indésirables.', 'success');
  });

  const fn = document.getElementById('f-newpass');
  if (fn) fn.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const password = fn.password.value;
    if (!strongEnough(password)) return msg('n-msg', 'Mot de passe trop faible : 8 caractères minimum, avec des lettres et des chiffres.');
    busy(fn, true);
    const { error } = await sb.auth.updateUser({ password });
    busy(fn, false);
    if (error) return msg('n-msg', esc(frenchError(error)));
    toast('Mot de passe mis à jour.');
    location.hash = '#/espace';
  });

  const lo = document.getElementById('b-logout');
  if (lo) lo.addEventListener('click', async () => {
    await sb.auth.signOut();
    toast('À bientôt.');
    location.hash = '#/';
  });
}

// ---------- routeur ----------
function parseRoute() {
  const h = location.hash || '#/';
  return h.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
}

async function router() {
  const [page, arg] = parseRoute();
  if (!configured) { $main.innerHTML = viewSetup(); return; }
  document.querySelectorAll('.tabbar a').forEach((a) => {
    const tab = a.dataset.tab;
    const on = (tab === 'accueil' && !page) || (tab === 'catalogue' && ['catalogue', 'univers', 'formation', 'tarifs'].includes(page)) || (tab === 'espace' && ['espace', 'connexion', 'inscription', 'mot-de-passe'].includes(page));
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const views = {
    catalogue: () => viewCatalogue(), univers: () => viewCatalogue(arg),
    formation: () => viewCourse(arg), tarifs: viewPricing, connexion: viewLogin, inscription: viewSignup,
    'mot-de-passe': viewForgot, 'nouveau-mot-de-passe': viewNewPassword, espace: viewMember,
    admin: () => (arg === 'photos' ? viewAdminPhotos() : viewNotFound()),
  };
  const fn = page ? (views[page] || viewNotFound) : viewHome;
  try {
    const html = await fn();
    if (html === '') return;
    $main.innerHTML = html;
    bindForms();
    bindAdminPhotos();
    window.scrollTo(0, 0);
    $main.focus({ preventScroll: true });
  } catch (e) {
    console.error(e);
    $main.innerHTML = `<section class="wrap"><div class="auth"><span class="eyebrow">Connexion</span><h1 class="h-l">Petit souci de réseau.</h1><p class="muted">${esc(frenchError(e))}</p><button class="btn" id="b-retry">Réessayer</button></div></section>`;
    document.getElementById('b-retry').addEventListener('click', () => location.reload());
  }
}

function go(hash) { history.replaceState(null, '', location.pathname + location.search + hash); }

// ---------- démarrage ----------
async function start() {
  renderAccount();
  if (!configured) { router(); return; }
  // Pas d'appel à Supabase dans ce rappel (recommandation Supabase)
  sb.auth.onAuthStateChange((event, s) => {
    session = s;
    if (event === 'SIGNED_OUT') profile = null;
    renderAccount();
  });
  const { data } = await sb.auth.getSession(); // traite aussi les liens reçus par e-mail
  session = data.session;
  if (session) { await loadProfile(); await checkDevice(); }
  if (/type=recovery/.test(initialHash)) go('#/nouveau-mot-de-passe');
  else if (/access_token=/.test(initialHash)) { go('#/espace'); toast('Ton compte est confirmé. Bienvenue !'); }
  else if (/error=/.test(initialHash)) {
    const p = new URLSearchParams(initialHash.replace(/^#/, ''));
    toast(/expired/i.test(p.get('error_description') || '') ? 'Ce lien a expiré. Demande-en un nouveau.' : 'Ce lien n’est plus valide.');
    go('#/connexion');
  }
  renderAccount();
  window.addEventListener('hashchange', router);
  router();
}
start();

// Application installable et plus rapide sur réseau lent
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
