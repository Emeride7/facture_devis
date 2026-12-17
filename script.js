/**
 * ProGestion V3.0 — Script principal
 * Version modernisée avec :
 * - Suppression des templates, Excel, WhatsApp, Catalogue, QR Code
 * - Mémoire des articles (autocomplétion)
 * - Refonte des paramètres (fiche entreprise)
 * - PDF premium
 * - Design modernisé
 */
(function () {
  'use strict';

  /* ============================================================
     SUPABASE
     ============================================================ */
  const SUPABASE_URL  = 'https://qpmxaxcyvwqhjhcbbjhc.supabase.co';
  const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFwbXhheGN5dndxaGpoY2JiamhjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzYwMDg1NjAsImV4cCI6MjA5MTU4NDU2MH0.D9KZ9-b1LK5oHH8W7sX0pYScQHWM0exJWTv8Mtbpvdg';

  let supabase;
  try {
    if (!window.supabase?.createClient) throw new Error('Supabase SDK non disponible');
    supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON);
  } catch (e) {
    console.warn('Supabase non chargé, mode dégradé :', e.message);
    supabase = {
      auth: {
        getSession:         async () => ({ data: { session: null }, error: null }),
        onAuthStateChange:  ()       => ({ data: { subscription: { unsubscribe: () => {} } } }),
        signInWithPassword: async () => ({ error: { message: 'Serveur indisponible' } }),
        signUp:             async () => ({ error: { message: 'Serveur indisponible' } }),
        signOut:            async () => ({})
      },
      from: () => ({
        select: () => ({ count: 'exact', head: true, eq: () => ({ eq: () => ({}) }) }),
        insert: async () => ({ error: null }),
        update: () => ({ eq: () => ({ eq: () => ({}) }) }),
        delete: () => ({ eq: () => ({ eq: () => ({}) }) })
      })
    };
  }

  /* ============================================================
     CONSTANTES
     ============================================================ */
  const DOC_LIMIT  = 10;
  const WA_NUMBER  = '22968908277';
  const MAX_UNDO   = 25;

  const STORAGE_KEYS = {
    draft:    'pg_draft.v7',
    counters: 'pg_counters.v7',
    clients:  'pg_clients.v7',
    settings: 'pg_settings.v7',
    articles: 'pg_articles.v7'
  };

  const MODES = {
    devis:    { label: 'DEVIS',     prefix: 'D', hasValidity: true  },
    facture:  { label: 'FACTURE',   prefix: 'F', hasValidity: false },
    bordereau: { label: 'BORDEREAU DE LIVRAISON', prefix: 'BL', hasValidity: false }
  };

  const STATUS_LABELS = {
    draft:    { label: 'Brouillon', icon: '📝', cls: 'status-draft'    },
    sent:     { label: 'Envoyé',    icon: '📤', cls: 'status-sent'     },
    accepted: { label: 'Accepté',   icon: '✅', cls: 'status-accepted' },
    invoiced: { label: 'Facturé',   icon: '💰', cls: 'status-invoiced' },
    paid:     { label: 'Payée',     icon: '💳', cls: 'status-paid'     },
    partial:  { label: 'Livraison partielle', icon: '⏳', cls: 'status-sent' },
    delivered:{ label: 'Livré',     icon: '📦', cls: 'status-paid'     },
    refused:  { label: 'Refusé',    icon: '❌', cls: 'status-refused'  },
    expired:  { label: 'Expiré',    icon: '⏰', cls: 'status-expired'  }
  };

  /* ============================================================
     ÉTAT GLOBAL
     ============================================================ */
  const state = {
    mode:          'devis',
    logoDataURL:   null,
    sigImgDataURL: null,
    draftId:       uid(),
    docStatus:     'draft',
    _saveTimer:    null,
    _asiTimer:     null,
    draggedRow:    null,
    currentUser:   null,
    docCount:      0,
    docLimit: DOC_LIMIT,
    currentView:   'editor',
    undoStack:     [],
    redoStack:     [],
    _undoLock:     false,
    settings:      loadSettings(),
    isFavorite:    false
  };

  /* ============================================================
     UTILITAIRES
     ============================================================ */
  // ----- Application Android (Capacitor) : partage natif du PDF -----
  const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

  async function nativeShareFile(blob, filename, text) {
    const { Filesystem, Share } = window.Capacitor.Plugins;
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    const w = await Filesystem.writeFile({ path: filename, data: btoa(bin), directory: 'CACHE' });
    await Share.share({ title: filename, text: text || '', files: [w.uri], dialogTitle: 'Envoyer ou enregistrer le document' });
  }

  // ----- Installation de l'application (navigateur) -----
  let _deferredInstall = null;
  const isStandalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  function showInstallBanner(ios) {
    if (isNative() || isStandalone()) return;
    try { if (window.localStorage.getItem('pg_install_dismissed')) return; } catch (_) {}
    const b = document.getElementById('installBanner'); if (!b) return;
    if (ios) {
      const hint = document.getElementById('installHint'); if (hint) hint.textContent = "Dans Safari : touchez « Partager », puis « Sur l'écran d'accueil ».";
      const bi = document.getElementById('btnInstall'); if (bi) bi.style.display = 'none';
    }
    b.style.display = '';
  }
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); _deferredInstall = e; showInstallBanner(false); });
  window.addEventListener('appinstalled', () => { _deferredInstall = null; const b = document.getElementById('installBanner'); if (b) b.style.display = 'none'; });
  if (/iphone|ipad|ipod/i.test(navigator.userAgent || '') && !isStandalone()) document.addEventListener('DOMContentLoaded', () => showInstallBanner(true));

  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    const sw = document.getElementById('themeSwitch'); if (sw) sw.checked = t === 'dark';
    const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = t === 'dark' ? '#0b1220' : '#047857';
  }

  function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    const v = m ? parseInt(m[1], 16) : 0x047857;
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  }

  // Montant en lettres (français)
  function nombreEnLettres(n) {
    n = Math.floor(Math.abs(n));
    if (n === 0) return 'zéro';
    const u = ['', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize'];
    const t = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante'];
    const lt100 = (x, last) => {
      if (x < 17) return u[x];
      if (x < 20) return 'dix-' + u[x - 10];
      if (x < 70) { const d = Math.floor(x / 10), r = x % 10; return t[d] + (r === 1 ? ' et un' : r ? '-' + u[r] : ''); }
      if (x < 80) { const r = x - 60; return 'soixante' + (r === 11 ? ' et onze' : '-' + lt100(r, last)); }
      const r = x - 80;
      return r === 0 ? 'quatre-vingt' + (last ? 's' : '') : 'quatre-vingt-' + lt100(r, last);
    };
    const lt1000 = (x, last) => {
      const h = Math.floor(x / 100), r = x % 100; let out = '';
      if (h) out = h === 1 ? 'cent' : u[h] + ' cent' + (r === 0 && last ? 's' : '');
      if (r) out += (out ? ' ' : '') + lt100(r, last);
      return out;
    };
    const parts = [];
    let rest = n;
    [[1e9, 'milliard'], [1e6, 'million']].forEach(([unit, name]) => {
      const q = Math.floor(rest / unit); rest %= unit;
      if (q) parts.push(lt1000(q, true) + ' ' + name + (q > 1 ? 's' : ''));
    });
    const th = Math.floor(rest / 1000); rest %= 1000;
    if (th) parts.push(th === 1 ? 'mille' : lt1000(th, false) + ' mille');
    if (rest) parts.push(lt1000(rest, true));
    return parts.join(' ');
  }
  const deviseEnLettres = c => ({ CFA: 'francs CFA', XOF: 'francs CFA', EUR: 'euros', USD: 'dollars US' }[c] || c);
  const montantPhrase = (total, curr, mode) => {
    const w = nombreEnLettres(Math.round(total));
    return `Arrêté ${mode === 'facture' ? 'la présente facture' : 'le présent devis'} à la somme de : ${w.charAt(0).toUpperCase() + w.slice(1)} ${deviseEnLettres(curr)}.`;
  };

  let _quotaToastAt = 0, _compacting = false;

  // Libère de la place : images en double dans l'historique, anciennes versions, historique limité à 60
  function emergencyCompact() {
    const S = window.localStorage;
    try { Object.keys(S).filter(k => /^pg_.*\.v[0-6]$/.test(k)).forEach(k => S.removeItem(k)); } catch (_) {}
    try {
      const k = historyKey(), h = JSON.parse(S.getItem(k)) || [];
      h.forEach(d => { if (d) { d.logo = null; d.sigImg = null; } });
      S.setItem(k, JSON.stringify(h.slice(0, 60)));
    } catch (_) {}
  }

  function safeSet(key, val) {
    try { window.localStorage.setItem(key, val); return true; }
    catch (e) {
      if (!_compacting) {
        _compacting = true;
        try {
          emergencyCompact();
          if (key === historyKey()) { try { val = JSON.stringify((JSON.parse(val) || []).map(d => d ? { ...d, logo: null, sigImg: null } : d).slice(0, 60)); } catch (_) {} }
          window.localStorage.setItem(key, val); _compacting = false; return true;
        } catch (_) { _compacting = false; }
      }
      if (Date.now() - _quotaToastAt > 60000) { _quotaToastAt = Date.now(); toast('Stockage du navigateur plein : supprimez quelques documents de l\'historique.', 'error', 5000); }
      return false;
    }
  }

  // Le logo et la signature ne sont plus recopiés dans chaque document : ils viennent de « Mon entreprise »
  function slimImages(d) {
    const s = state.settings || {};
    if (d.logo && s.logo && d.logo === s.logo) d.logo = null;
    if (d.sigImg && s.signature && d.sigImg === s.signature) d.sigImg = null;
    return d;
  }

  function shrinkImage(dataUrl, maxDim = 400) {
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, maxDim / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL(/^data:image\/jpeg/.test(dataUrl) ? 'image/jpeg' : 'image/png', 0.85));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  // Nettoyage unique au démarrage : supprime les images en double déjà stockées
  async function compactStorage() {
    try {
      const s = state.settings || {};
      let changed = false;
      for (const k of ['logo', 'signature']) {
        if (s[k] && s[k].length > 150000) { s[k] = await shrinkImage(s[k]); changed = true; }
      }
      if (changed) saveSettings(s);
      const hist = getHistory();
      let n = 0;
      hist.forEach(d => {
        if (!d) return;
        const before = (d.logo || '').length + (d.sigImg || '').length;
        slimImages(d);
        if (d.logo && d.logo.length > 150000) d.logo = null;
        if (d.sigImg && d.sigImg.length > 150000) d.sigImg = null;
        if (((d.logo || '').length + (d.sigImg || '').length) !== before) n++;
      });
      if (n) saveHistory(hist);
      try { Object.keys(window.localStorage).filter(k => /^pg_.*\.v[0-6]$/.test(k)).forEach(k => window.localStorage.removeItem(k)); } catch (_) {}
    } catch (e) { console.warn('compactStorage', e); }
  }

  function readImage(file, maxDim = 480) {
    return new Promise(resolve => {
      const r = new FileReader();
      r.onload = () => {
        const img = new Image();
        img.onload = () => {
          const k = Math.min(1, maxDim / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.85));
        };
        img.onerror = () => resolve(r.result);
        img.src = r.result;
      };
      r.readAsDataURL(file);
    });
  }

  function uid() {
    return (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  const $  = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

  function fmt(n) {
    const r = Math.round(Number(n) || 0);
    return r.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }

  function num(v, min = 0) {
    const x = parseFloat(v);
    return Number.isFinite(x) ? Math.max(min, x) : min;
  }

  function todayISO() { return new Date().toISOString().split('T')[0]; }

  function localDate(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  }

  function daysUntil(isoDate) {
    if (!isoDate) return null;
    const diff = new Date(isoDate) - new Date(todayISO());
    return Math.ceil(diff / 86400000);
  }

  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function toast(msg, type = 'info', duration = 2800) {
    const el = $('#toast');
    if (!el) return;
    const colors = { success: '#14532d', error: '#7f1d1d', warning: '#78350f', info: 'var(--primary)' };
    const icons  = { success: '✅', error: '❌', warning: '⚠️', info: 'ℹ️' };
    el.textContent = `${icons[type] || ''} ${msg}`;
    el.style.background = colors[type] || colors.info;
    el.classList.add('show');
    clearTimeout(window._toastTimer);
    window._toastTimer = setTimeout(() => el.classList.remove('show'), duration);
  }

  /* ============================================================
     PARAMÈTRES / SETTINGS (Fiche entreprise)
     ============================================================ */
  function defaultSettings() {
    return {
      companyName: '',
      managerName: '',
      managerFirstname: '',
      ifu: '',
      rccm: '',
      address: '',
      city: '',
      country: '',
      phone: '',
      email: '',
      website: '',
      defaultCurrency: 'CFA',
      logo: null,
      signature: null,
      paymentTerms: '',
      pdfTemplate: 'classic',
      accentColor: '#047857',
      paymentDetails: '',
      showQR: false,
      amountWords: true,
      generalTerms: '',
      footer: '',
      vatRate: 18,
      reminders: true
    };
  }

  function loadSettings() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.settings));
      return { ...defaultSettings(), ...raw };
    } catch {
      return defaultSettings();
    }
  }

  function saveSettings(s) {
    safeSet(STORAGE_KEYS.settings, JSON.stringify(s));
    pushUserData();
  }

  function applySettingsToEditor(onlyEmpty = false) {
    const s = state.settings;
    const set = (id, val) => { const el = $(id); if (el && !(onlyEmpty && el.value)) el.value = val || ''; };
    set('#emitterName', s.companyName);
    set('#emitterAddress', s.address);
    set('#emitterExtra', `${s.city || ''} ${s.country || ''}`.trim());
    set('#emitterTel', s.phone);
    set('#emitterEmail', s.email);
    set('#signatoryName', [s.managerFirstname, s.managerName].filter(Boolean).join(' '));
    set('#placeOfIssue', s.city);
    if (!onlyEmpty) { set('#currency', s.defaultCurrency || 'CFA'); set('#vatRate', s.vatRate || 18); }
    
    if (s.logo && !(onlyEmpty && state.logoDataURL)) {
      state.logoDataURL = s.logo;
      const lp = $('#logoPreview'), lph = $('#logoPlaceholder');
      if (lp) { lp.src = s.logo; lp.style.display = 'block'; }
      if (lph) lph.style.display = 'none';
    }
    
    if (s.signature && !(onlyEmpty && state.sigImgDataURL)) {
      state.sigImgDataURL = s.signature;
      const sp = $('#sigImgPreview'), sph = $('#sigUploadPlaceholder'), scb = $('#btnClearSig');
      if (sp) { sp.src = s.signature; sp.style.display = 'block'; }
      if (sph) sph.style.display = 'none';
      if (scb) scb.style.display = 'flex';
    }
    
    if (s.paymentTerms && !($('#docNotes')?.value && onlyEmpty)) set('#docNotes', s.paymentTerms + (s.generalTerms ? '\n\n' + s.generalTerms : ''));
  }

  function populateSettingsPanel() {
    const s = state.settings;
    const set = (id, val) => { const el = $(id); if (el) el.value = val || ''; };
    set('#settingCompanyName', s.companyName);
    set('#settingManagerName', s.managerName);
    set('#settingManagerFirstname', s.managerFirstname);
    set('#settingIfu', s.ifu);
    set('#settingRccm', s.rccm);
    set('#settingAddress', s.address);
    set('#settingCity', s.city);
    set('#settingCountry', s.country);
    set('#settingPhone', s.phone);
    set('#settingEmail', s.email);
    set('#settingWebsite', s.website);
    set('#settingDefaultCurrency', s.defaultCurrency || 'CFA');
    set('#settingVatRate', s.vatRate ?? 18);
    set('#settingPaymentTerms', s.paymentTerms || '');
    set('#settingPdfTemplate', s.pdfTemplate || 'classic');
    set('#settingAccent', s.accentColor || '#047857');
    set('#settingPaymentDetails', s.paymentDetails || '');
    if ($('#settingShowQR')) $('#settingShowQR').checked = !!s.showQR;
    if ($('#settingAmountWords')) $('#settingAmountWords').checked = s.amountWords !== false;
    set('#settingGeneralTerms', s.generalTerms || '');
    set('#settingFooter', s.footer || '');
    if ($('#settingReminders')) $('#settingReminders').checked = s.reminders !== false;
    
    // Logo preview
    const logoPreview = $('#settingsLogoPreview');
    if (s.logo && logoPreview) {
      logoPreview.innerHTML = `<img src="${s.logo}" alt="Logo">`;
    } else if (logoPreview) {
      logoPreview.innerHTML = '<i class="fas fa-building"></i>';
    }
    
    // Signature preview
    const sigPreview = $('#settingsSigPreview');
    if (s.signature && sigPreview) {
      sigPreview.innerHTML = `<img src="${s.signature}" alt="Signature">`;
    } else if (sigPreview) {
      sigPreview.innerHTML = '<i class="fas fa-signature"></i><span>Aucune signature</span>';
    }
    
    // Show remove buttons if needed
    const logoRemove = $('#settingsLogoRemove');
    if (logoRemove) logoRemove.style.display = s.logo ? 'flex' : 'none';
    const sigRemove = $('#settingsSigRemove');
    if (sigRemove) sigRemove.style.display = s.signature ? 'flex' : 'none';
  }

  function bindSettingsEvents() {
    // Logo upload
    $('#settingsLogoUploadBtn')?.addEventListener('click', () => $('#settingsLogoUpload')?.click());
    $('#settingsLogoUpload')?.addEventListener('change', e => {
      const file = e.target.files?.[0];
      if (!file) return;
      readImage(file).then(dataUrl => {
        const ev = { target: { result: dataUrl } };
        state.settings.logo = ev.target.result;
        const preview = $('#settingsLogoPreview');
        if (preview) preview.innerHTML = `<img src="${ev.target.result}" alt="Logo">`;
        const remove = $('#settingsLogoRemove');
        if (remove) remove.style.display = 'flex';
        toast('Logo importé', 'success');
      });
    });
    
    $('#settingsLogoRemove')?.addEventListener('click', () => {
      state.settings.logo = null;
      const preview = $('#settingsLogoPreview');
      if (preview) preview.innerHTML = '<i class="fas fa-building"></i>';
      const remove = $('#settingsLogoRemove');
      if (remove) remove.style.display = 'none';
      toast('Logo supprimé', 'info');
    });
    
    // Signature upload
    $('#settingsSigUploadBtn')?.addEventListener('click', () => $('#settingsSigUpload')?.click());
    $('#settingsSigUpload')?.addEventListener('change', e => {
      const file = e.target.files?.[0];
      if (!file) return;
      readImage(file).then(dataUrl => {
        const ev = { target: { result: dataUrl } };
        state.settings.signature = ev.target.result;
        const preview = $('#settingsSigPreview');
        if (preview) preview.innerHTML = `<img src="${ev.target.result}" alt="Signature">`;
        const remove = $('#settingsSigRemove');
        if (remove) remove.style.display = 'flex';
        toast('Signature importée', 'success');
      });
    });
    
    $('#settingsSigRemove')?.addEventListener('click', () => {
      state.settings.signature = null;
      const preview = $('#settingsSigPreview');
      if (preview) preview.innerHTML = '<i class="fas fa-signature"></i><span>Aucune signature</span>';
      const remove = $('#settingsSigRemove');
      if (remove) remove.style.display = 'none';
      toast('Signature supprimée', 'info');
    });
    
    // Save settings
    $('#btnSettingsSave')?.addEventListener('click', () => {
      const get = (id) => $(id)?.value || '';
      state.settings = {
        ...state.settings,
        companyName: get('#settingCompanyName'),
        managerName: get('#settingManagerName'),
        managerFirstname: get('#settingManagerFirstname'),
        ifu: get('#settingIfu'),
        rccm: get('#settingRccm'),
        address: get('#settingAddress'),
        city: get('#settingCity'),
        country: get('#settingCountry'),
        phone: get('#settingPhone'),
        email: get('#settingEmail'),
        website: get('#settingWebsite'),
        defaultCurrency: get('#settingDefaultCurrency') || 'CFA',
        vatRate: num($('#settingVatRate')?.value, 0) || 18,
        paymentTerms: get('#settingPaymentTerms'),
        pdfTemplate: get('#settingPdfTemplate') || 'classic',
        accentColor: $('#settingAccent')?.value || '#047857',
        paymentDetails: get('#settingPaymentDetails'),
        showQR: !!$('#settingShowQR')?.checked,
        amountWords: $('#settingAmountWords')?.checked !== false,
        generalTerms: get('#settingGeneralTerms'),
        footer: get('#settingFooter'),
        reminders: $('#settingReminders')?.checked !== false
      };
      saveSettings(state.settings);
      applySettingsToEditor(true);
      renderDashboard();
      toast('Informations enregistrées', 'success');
    });
  }

  /* ============================================================
     SYNCHRO COMPTE (paramètres, clients, articles, compteurs)
     ============================================================ */
  let _syncTimer = null;
  function pushUserData() {
    if (!state.currentUser) return;
    safeSet('pg_userdata_dirty', '1');
    clearTimeout(_syncTimer);
    _syncTimer = setTimeout(async () => {
      try {
        const r = await supabase.from('user_data').upsert({
          user_id: state.currentUser.id,
          settings: state.settings, clients: getClients(), articles: getArticles(), counters: getCounters(),
          updated_at: new Date().toISOString()
        });
        if (!r?.error) window.localStorage.removeItem('pg_userdata_dirty');
      } catch (e) { console.warn('Sync user_data:', e); }
    }, 1500);
  }

  async function pullUserData() {
    if (!state.currentUser) return;
    if (window.localStorage.getItem('pg_userdata_dirty')) { pushUserData(); return; }   // modifications locales non envoyées : on les garde
    try {
      const { data, error } = await supabase.from('user_data').select('*').eq('user_id', state.currentUser.id).maybeSingle();
      if (error || !data) { pushUserData(); return; }
      if (data.settings && Object.keys(data.settings).length) safeSet(STORAGE_KEYS.settings, JSON.stringify(data.settings));
      if (Array.isArray(data.clients) && data.clients.length) safeSet(STORAGE_KEYS.clients, JSON.stringify(data.clients));
      if (Array.isArray(data.articles) && data.articles.length) safeSet(STORAGE_KEYS.articles, JSON.stringify(data.articles));
      const local = getCounters(), remote = data.counters || {}, merged = {};
      new Set([...Object.keys(local), ...Object.keys(remote)]).forEach(k => { merged[k] = Math.max(local[k] || 0, remote[k] || 0); });
      safeSet(STORAGE_KEYS.counters, JSON.stringify(merged));
    } catch (e) { console.warn('Pull user_data:', e); }
  }

  /* ============================================================
     MÉMOIRE DES ARTICLES
     ============================================================ */
  function getArticles() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.articles)) || []; }
    catch { return []; }
  }

  function saveArticles(list) {
    safeSet(STORAGE_KEYS.articles, JSON.stringify(list.slice(0, 200)));
    pushUserData();
  }

  function addArticle(designation, qty, price) {
    if (!designation || !designation.trim()) return;
    const articles = getArticles();
    const existing = articles.findIndex(a => a.designation.toLowerCase() === designation.toLowerCase());
    const article = { designation: designation.trim(), qty: num(qty, 0) || 1, price: num(price, 0), uses: 1, lastUsed: new Date().toISOString() };
    if (existing >= 0) {
      articles[existing].uses += 1;
      articles[existing].lastUsed = new Date().toISOString();
      articles[existing].qty = article.qty;
      articles[existing].price = article.price;
    } else {
      articles.unshift(article);
    }
    saveArticles(articles);
    populateItemDatalist();
  }

  function populateItemDatalist() {
    const dl = $('#itemDatalist');
    if (!dl) return;
    const articles = getArticles().slice(0, 80);
    const curr = state.settings?.defaultCurrency || 'CFA';
    dl.innerHTML = articles.map(item => 
      `<option value="${escHtml(item.designation)}">${fmt(item.price)} ${curr}</option>`
    ).join('');
  }

  function getArticleSuggestions(query) {
    if (!query || query.length < 2) return [];
    const q = query.toLowerCase();
    return getArticles()
      .filter(a => a.designation.toLowerCase().includes(q))
      .slice(0, 8);
  }

  /* ============================================================
     CARNET CLIENTS
     ============================================================ */
  function getClients() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.clients)) || []; }
    catch { return []; }
  }

  function saveClients(list) {
    safeSet(STORAGE_KEYS.clients, JSON.stringify(list));
    pushUserData();
  }

  function saveCurrentClient() {
    const name = $('#clientName')?.value?.trim();
    if (!name) { toast('Renseignez d\'abord le nom du client', 'warning'); return; }
    const clients = getClients();
    const existing = clients.findIndex(c => c.name.toLowerCase() === name.toLowerCase());
    const clientData = {
      id:      existing >= 0 ? clients[existing].id : uid(),
      name,
      address: $('#clientAddress')?.value || '',
      extra:   $('#clientExtra')?.value   || '',
      siret:   $('#clientSiret')?.value   || '',
      tel:     $('#clientTel')?.value     || '',
      email:   $('#clientEmail')?.value   || '',
      savedAt: new Date().toISOString()
    };
    if (existing >= 0) { clients[existing] = clientData; }
    else { clients.unshift(clientData); }
    saveClients(clients);
    populateClientDatalist();
    toast(existing >= 0 ? 'Client mis à jour' : 'Client enregistré', 'success');
  }

  function fillClientFields(c) {
    if (!c) return;
    const set = (id, v) => { const el = $(id); if (el) el.value = v || ''; };
    set('#clientName',    c.name);
    set('#clientAddress', c.address);
    set('#clientExtra',   c.extra);
    set('#clientSiret',   c.siret);
    set('#clientTel',     c.tel);
    set('#clientEmail',   c.email);
    scheduleSave();
  }

  function renderClientsView() {
    const grid = $('#clientsGrid');
    if (!grid) return;
    const q = ($('#clientsSearch')?.value || '').toLowerCase();
    const clients = getClients().filter(c => !q || c.name.toLowerCase().includes(q) || (c.tel || '').includes(q));

    grid.innerHTML = '';
    if (clients.length === 0) {
      grid.innerHTML = `<div class="history-empty">
        <i class="fas fa-address-book"></i>
        ${q ? 'Aucun client trouvé' : 'Aucun client enregistré.'}
      </div>`;
      return;
    }

    clients.forEach(c => {
      const docs = getHistory().filter(d => d.client?.name?.toLowerCase() === c.name.toLowerCase());
      const ca   = docs.reduce((s, d) => s + computeTTC(d), 0);
      const card = document.createElement('div');
      card.className = 'client-card';
      card.innerHTML = `
        <div style="display:flex;align-items:flex-start;gap:10px">
          <div class="cc-avatar">${c.name.charAt(0).toUpperCase()}</div>
          <div style="flex:1;min-width:0">
            <div class="cc-name">${escHtml(c.name)}</div>
            <div class="cc-info">
              ${c.tel     ? `<div>📞 ${escHtml(c.tel)}</div>` : ''}
              ${c.email   ? `<div>✉️ ${escHtml(c.email)}</div>` : ''}
              ${c.address ? `<div>📍 ${escHtml(c.address)}</div>` : ''}
            </div>
          </div>
        </div>
        <div class="cc-stats">
          <div class="cc-stat"><div class="cc-stat-label">Documents</div><div class="cc-stat-value">${docs.length}</div></div>
          <div class="cc-stat"><div class="cc-stat-label">CA total</div><div class="cc-stat-value">${fmt(ca)} ${state.settings?.defaultCurrency || 'CFA'}</div></div>
        </div>
        <div class="cc-actions">
          <button class="cc-btn cc-btn-new" data-id="${c.id}"><i class="fas fa-plus"></i> Nouveau doc</button>
          <button class="cc-btn cc-btn-del" data-id="${c.id}"><i class="fas fa-trash"></i></button>
        </div>`;
      grid.appendChild(card);
    });

    grid.onclick = e => {
      const newBtn = e.target.closest('.cc-btn-new');
      const delBtn = e.target.closest('.cc-btn-del');
      if (newBtn) {
        const c = getClients().find(x => x.id === newBtn.dataset.id);
        if (c) { fillClientFields(c); switchView('editor'); resetToNew(false, c); toast(`Document pour ${c.name}`, 'info'); }
      }
      if (delBtn) {
        if (confirm('Supprimer ce client ?')) {
          const list = getClients().filter(x => x.id !== delBtn.dataset.id);
          saveClients(list);
          renderClientsView();
          toast('Client supprimé', 'warning');
        }
      }
    };
  }

  function openClientPicker() {
    const modal = $('#clientPickerModal');
    if (!modal) return;
    modal.classList.add('open');
    renderClientPickerList('');
    $('#clientPickerSearch')?.focus();
  }

  function renderClientPickerList(q) {
    const list = $('#clientPickerList');
    if (!list) return;
    const clients = getClients().filter(c => !q || c.name.toLowerCase().includes(q.toLowerCase()));
    list.innerHTML = '';
    if (clients.length === 0) {
      list.innerHTML = `<div style="text-align:center;padding:1.5rem;color:var(--text-light);font-size:0.85rem">
        ${q ? 'Aucun résultat' : 'Aucun client enregistré'}
      </div>`;
      return;
    }
    clients.forEach(c => {
      const item = document.createElement('div');
      item.className = 'client-picker-item';
      item.innerHTML = `
        <div class="cpi-avatar">${c.name.charAt(0).toUpperCase()}</div>
        <div>
          <div class="cpi-name">${escHtml(c.name)}</div>
          <div class="cpi-info">${escHtml([c.tel, c.email].filter(Boolean).join(' · '))}</div>
        </div>`;
      item.addEventListener('click', () => {
        fillClientFields(c);
        $('#clientPickerModal').classList.remove('open');
        toast(`Client sélectionné : ${c.name}`, 'success');
      });
      list.appendChild(item);
    });
  }

  function populateClientDatalist() {
    const dl = $('#clientDatalist');
    if (!dl) return;
    const names = [...new Set([
      ...getClients().map(c => c.name),
      ...getHistory().map(d => d.client?.name).filter(Boolean)
    ])];
    dl.innerHTML = names.map(n => `<option value="${escHtml(n)}">`).join('');
  }

  /* ============================================================
     NUMÉROTATION AUTOMATIQUE
     ============================================================ */
  function peekNextNumber(mode) {
    const { prefix } = MODES[mode] || MODES.devis;
    const year = String(new Date().getFullYear()).slice(-2);
    const counters = getCounters();
    const key  = `${mode}-${year}`;
    const next = (counters[key] || 0) + 1;
    return `${prefix}${year}-${String(next).padStart(4, '0')}`;
  }

  function consumeNextNumber(mode) {
    const { prefix } = MODES[mode] || MODES.devis;
    const year = String(new Date().getFullYear()).slice(-2);
    const counters = getCounters();
    const key  = `${mode}-${year}`;
    const next = (counters[key] || 0) + 1;
    counters[key] = next;
    safeSet(STORAGE_KEYS.counters, JSON.stringify(counters));
    pushUserData();
    return `${prefix}${year}-${String(next).padStart(4, '0')}`;
  }

  function getCounters() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.counters)) || {}; }
    catch { return {}; }
  }

  /* ============================================================
     MODE DEVIS / FACTURE / PRO FORMA
     ============================================================ */
  function setMode(mode) {
    if (!MODES[mode]) mode = 'devis';
    state.mode = mode;
    const { label, hasValidity } = MODES[mode];
    if ($('#docTitle'))     $('#docTitle').textContent = label;
    if ($('#docTypeBadge')) $('#docTypeBadge').textContent = label;

    $$('.mode-nav-btn').forEach(b => b.classList.remove('active'));
    $('#navDevis')?.classList[mode === 'devis'    ? 'add' : 'remove']('active');
    $('#navFacture')?.classList[mode === 'facture'  ? 'add' : 'remove']('active');
    $('#navProforma')?.classList[mode === 'proforma' ? 'add' : 'remove']('active');

    const vc = $('#validityContainer');
    if (vc) vc.style.display = hasValidity ? '' : 'none';

    // Bordereau de livraison : champs, colonnes et statuts adaptés
    const isBL = mode === 'bordereau';
    $('#navBordereau')?.classList[isBL ? 'add' : 'remove']('active');
    document.body.dataset.docmode = mode;
    $('#itemsTable')?.classList.toggle('bl-mode', isBL);
    $$('.bl-only').forEach(el => { el.style.display = isBL ? '' : 'none'; });
    const thQ = $('#thQty'), thT = $('#thTotal');
    if (thQ) thQ.textContent = isBL ? 'Qté commandée' : 'Qté';
    if (thT) thT.textContent = isBL ? 'Reste' : 'Total HT';
    const nt = $('#notesTitle'); if (nt) nt.textContent = isBL ? 'Observations' : 'Conditions commerciales';
    const nta = $('#docNotes'); if (nta && !nta.dataset.ph) nta.dataset.ph = nta.placeholder;
    if (nta) nta.placeholder = isBL ? 'Observations : état des colis, réserves, remarques du client…' : nta.dataset.ph;
    const mk = $('#btnMakeBL'); if (mk) mk.style.display = isBL ? 'none' : '';
    const mk2 = $('#btnMakeBL2'); if (mk2) mk2.style.display = isBL ? 'none' : '';
    const sel = $('#docStatus');
    if (sel) {
      if (!state._statusOptsHTML) state._statusOptsHTML = sel.innerHTML;
      sel.innerHTML = isBL
        ? '<option value="draft">📝 Préparé</option><option value="partial">⏳ Livraison partielle</option><option value="delivered">📦 Livré</option>'
        : state._statusOptsHTML;
      const keep = [...sel.options].some(o => o.value === (state.docStatus || 'draft')) ? (state.docStatus || 'draft') : 'draft';
      sel.value = keep; sel.dataset.val = keep; state.docStatus = keep;
    }
    recalculate();

    // Sync mobile type popup button + options
    $$('.mbn-type-popup-option').forEach(b => {
      b.classList[b.dataset.mode === mode ? 'add' : 'remove']('active');
    });
    const mbnLbl = $('#mbnTypeLabel');
    const modeDisplayName = mode === 'bordereau' ? 'Bordereau' : label.charAt(0) + label.slice(1).toLowerCase();
    if (mbnLbl) mbnLbl.textContent = modeDisplayName;
    const mbnTypeIcon = $('#mbnTypeIcon');
    const iconMap = { devis: 'fa-file-alt', facture: 'fa-file-invoice-dollar', bordereau: 'fa-truck' };
    if (mbnTypeIcon) { mbnTypeIcon.className = 'fas ' + (iconMap[mode] || 'fa-file-alt'); }
    const mbnTypeBtn2 = $('#mbnTypeBtn');
    if (mbnTypeBtn2) mbnTypeBtn2.classList[mode !== 'devis' ? 'add' : 'remove']('type-active');

    updateBreadcrumb();
  }

  /* ============================================================
     BORDEREAU DE LIVRAISON : création depuis une facture / un devis, suivi des livraisons partielles
     ============================================================ */
  // Quantités déjà livrées pour un document source, par ligne (hors bordereau en cours d'édition)
  function deliveredMap(refMode, refNumber, excludeBlNumber) {
    const map = {};
    getHistory().forEach(b => {
      if (b.mode !== 'bordereau' || !b.refDoc || b.refDoc.mode !== refMode || b.refDoc.docNumber !== refNumber) return;
      if (excludeBlNumber && b.docNumber === excludeBlNumber) return;
      (b.items || []).forEach(it => { if (it.srcId) map[it.srcId] = (map[it.srcId] || 0) + num(it.delivered); });
    });
    return map;
  }

  function deliveryProgress(item) {
    if (item.mode === 'bordereau') return null;
    const bls = getHistory().filter(b => b.mode === 'bordereau' && b.refDoc && b.refDoc.mode === item.mode && b.refDoc.docNumber === item.docNumber);
    if (!bls.length) return null;
    const ordered = (item.items || []).reduce((t, it) => t + num(it.qty), 0);
    const delivered = bls.reduce((t, b) => t + (b.items || []).reduce((x, it) => x + num(it.delivered), 0), 0);
    return { ordered, delivered, count: bls.length };
  }

  function blAutoStatus(d) {
    const items = d.items || [];
    const done = items.reduce((t, it) => t + num(it.prev) + num(it.delivered), 0);
    const rest = items.reduce((t, it) => t + Math.max(0, num(it.qty) - num(it.prev) - num(it.delivered)), 0);
    if (done <= 0) return 'draft';
    return rest > 0 ? 'partial' : 'delivered';
  }

  function createDeliveryFrom(src) {
    if (!src || !(src.items || []).some(it => (it.designation || '').trim() || num(it.qty))) { toast('Ajoutez d\'abord des lignes au document', 'error'); return; }
    const done = deliveredMap(src.mode, src.docNumber, null);
    const items = src.items.map(it => {
      const prev = Math.min(num(it.qty), done[it.id] || 0);
      return { id: uid(), srcId: it.id, designation: it.designation, qty: num(it.qty), price: num(it.price), prev, delivered: Math.max(0, num(it.qty) - prev) };
    });
    const refLabel = (MODES[src.mode]?.label || '').charAt(0) + (MODES[src.mode]?.label || '').slice(1).toLowerCase();
    const data = {
      id: uid(), mode: 'bordereau', docStatus: 'draft',
      docNumber: peekNextNumber('bordereau'), docDate: todayISO(),
      blRef: `${refLabel} n° ${src.docNumber}`, refDoc: { mode: src.mode, docNumber: src.docNumber, id: src.id || null },
      deliveryAddress: [src.client?.address, src.client?.extra].filter(Boolean).join(', '), carrier: '', notes: '',
      emitter: src.emitter, client: src.client, signatoryName: src.signatoryName, signatoryRole: src.signatoryRole, placeOfIssue: src.placeOfIssue,
      logo: src.logo || null, sigImg: src.sigImg || null, currency: src.currency, items
    };
    state.mode = 'bordereau';
    applyData(data);
    switchView('editor');
    recalculate(); scheduleSave();
    toast(`Bordereau ${data.docNumber} créé à partir du ${refLabel.toLowerCase()} ${src.docNumber}`, 'success', 4500);
  }

  // Devis ↔ Facture : le numéro automatique suit le type (F26-… pour une facture), sauf s'il a été modifié à la main
  function switchModeKeepNumber(newMode) {
    const dn = $('#docNumber'), old = state.mode;
    const wasAuto = dn && (!dn.value || dn.value === peekNextNumber(old));
    setMode(newMode);
    if (dn && wasAuto) dn.value = peekNextNumber(newMode);
    scheduleSave();
  }

  // Nouveau document d'un autre type (un bordereau ne se « convertit » pas en devis)
  function startFresh(mode) {
    const d = collectData();
    const hasContent = (d.client?.name || '').trim() || (d.items || []).some(it => (it.designation || '').trim());
    if (hasContent && !confirm('Créer un nouveau document ? Le brouillon actuel sera remplacé (pensez à l\'enregistrer).')) return;
    state.mode = mode; resetToNew(false); switchView('editor');
  }

  /* ============================================================
     STATUT DU DOCUMENT
     ============================================================ */
  function setStatus(status) {
    state.docStatus = status || 'draft';
    const sel = $('#docStatus');
    if (sel) {
      sel.value = state.docStatus;
      sel.dataset.val = state.docStatus;
    }
  }

  /* ============================================================
     SIDEBAR & NAVIGATION PAR VUES
     ============================================================ */
  function bindSidebarEvents() {
    const sidebar = $('#sidebar');
    const toggleBtn = $('#sidebarToggle');

    toggleBtn?.addEventListener('click', () => {
      sidebar?.classList.toggle('collapsed');
    });

    $$('.sidebar-nav-item[data-view]').forEach(btn => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    $$('.mode-nav-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const m = btn.dataset.mode;
        if ((m === 'bordereau') !== (state.mode === 'bordereau')) { startFresh(m); return; }
        switchModeKeepNumber(m);
        switchView('editor');
      });
    });

    $('#navNew')?.addEventListener('click', () => {
      if (confirm('Créer un nouveau document ? Le brouillon actuel sera conservé dans l\'historique.')) {
        resetToNew(false);
        switchView('editor');
        toast('Nouveau document créé', 'success');
      }
    });

    $$('.mbn-item[data-view]').forEach(btn => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // D4 — Bouton Type → popup mobile
    const mbnTypeBtn = $('#mbnTypeBtn');
    const mbnTypePopup = $('#mbnTypePopup');
    const mbnTypeBackdrop = $('#mbnTypeBackdrop');

    function openTypePopup() {
      if (!mbnTypePopup || !mbnTypeBackdrop) return;
      mbnTypePopup.classList.add('open');
      mbnTypeBackdrop.classList.add('open');
    }
    function closeTypePopup() {
      if (!mbnTypePopup || !mbnTypeBackdrop) return;
      mbnTypePopup.classList.remove('open');
      mbnTypeBackdrop.classList.remove('open');
    }

    mbnTypeBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      mbnTypePopup?.classList.contains('open') ? closeTypePopup() : openTypePopup();
    });
    mbnTypeBackdrop?.addEventListener('click', closeTypePopup);

    $$('.mbn-type-popup-option').forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode;
        if ((mode === 'bordereau') !== (state.mode === 'bordereau')) { closeTypePopup(); startFresh(mode); return; }
        switchModeKeepNumber(mode);
        switchView('editor');
        closeTypePopup();
      });
    });

    // D3 — Barre nav mobile auto-masquage au scroll
    (function setupNavAutoHide() {
      const nav = $('#mobileBottomNav');
      const scroll = document.querySelector('.page-scroll');
      if (!nav || !scroll) return;
      let lastY = scroll.scrollTop;
      let ticking = false;
      scroll.addEventListener('scroll', () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(() => {
          const currentY = scroll.scrollTop;
          const mab = document.getElementById('mobileActionBar');
          if (currentY > lastY + 4) {
            nav.classList.add('nav-hidden');
            mab?.classList.add('nav-hidden');
          } else if (currentY < lastY - 4) {
            nav.classList.remove('nav-hidden');
            mab?.classList.remove('nav-hidden');
          }
          lastY = currentY;
          ticking = false;
        });
      }, { passive: true });
    })();

    // Bouton Retour du téléphone : revient à l'écran précédent au lieu de quitter l'app
    (function setupBackButton() {
      if (!window.history || !history.pushState) return;
      let exitArmed = false;
      try {
        history.replaceState({ pg: 'root' }, '');
        history.pushState({ pg: 'app', view: state.currentView || 'dashboard' }, '');
      } catch (e) { return; }
      window.__pgHist = true;
      window.addEventListener('popstate', (e) => {
        const s = e.state;
        if (s && s.pg === 'app' && s.view) { switchView(s.view, true); return; }
        // Racine atteinte : on revient au tableau de bord, puis on demande confirmation pour quitter
        if (state.currentView && state.currentView !== 'dashboard') {
          switchView('dashboard', true);
          try { history.pushState({ pg: 'app', view: 'dashboard' }, ''); } catch (err) {}
          return;
        }
        if (exitArmed) { exitArmed = false; history.back(); return; }
        exitArmed = true;
        toast('Appuyez encore sur Retour pour quitter', 'info', 2000);
        try { history.pushState({ pg: 'app', view: 'dashboard' }, ''); } catch (err) {}
        setTimeout(() => { exitArmed = false; }, 2000);
      });
    })();

    // Tirer vers le bas pour actualiser (le brouillon est sauvegardé automatiquement)
    (function setupPullToRefresh() {
      const scroll = document.querySelector('.page-scroll');
      if (!scroll) return;
      const ind = document.createElement('div');
      ind.className = 'ptr-indicator';
      ind.innerHTML = '<i class="fas fa-arrow-down"></i>';
      document.body.appendChild(ind);
      let startY = 0, dy = 0, active = false;
      const MAX = 90, TRIGGER = 70;
      scroll.addEventListener('touchstart', (e) => {
        active = false; dy = 0;
        if (scroll.scrollTop > 0 || e.touches.length !== 1) return;
        if (e.target.closest && e.target.closest('input,textarea,select,.items-table,.modal,[contenteditable]')) return;
        startY = e.touches[0].clientY; active = true;
      }, { passive: true });
      scroll.addEventListener('touchmove', (e) => {
        if (!active) return;
        dy = e.touches[0].clientY - startY;
        if (dy <= 0 || scroll.scrollTop > 0) { ind.style.opacity = 0; return; }
        const p = Math.min(dy, MAX);
        ind.style.opacity = Math.min(1, p / TRIGGER);
        ind.style.transform = 'translate(-50%,' + (p - 10) + 'px) rotate(' + (p >= TRIGGER ? 180 : 0) + 'deg)';
      }, { passive: true });
      scroll.addEventListener('touchend', () => {
        if (!active) return;
        active = false;
        if (dy >= TRIGGER && scroll.scrollTop <= 0) {
          ind.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
          ind.style.opacity = 1; ind.style.transform = 'translate(-50%,50px)';
          try { navigator.serviceWorker?.getRegistration().then(r => r && r.update()); } catch (e) {}
          setTimeout(() => location.reload(), 250);
        } else {
          ind.style.opacity = 0; ind.style.transform = 'translate(-50%,-10px)';
        }
      }, { passive: true });
    })();
  }

  function switchView(view, fromHistory) {
    state.currentView = view;

    $$('.view-panel').forEach(p => p.classList.remove('active'));
    const panelMap = { dashboard: 'viewDashboard', editor: 'viewEditor', history: 'viewHistory', clients: 'viewClients', settings: 'viewSettings' };
    $('#' + (panelMap[view] || 'viewEditor'))?.classList.add('active');

    $$('.sidebar-nav-item').forEach(b => b.classList.remove('active'));
    const navMap = { dashboard: 'navDashboard', editor: 'navNew', history: 'navHistory', clients: 'navClients', settings: 'navSettings' };
    if (navMap[view]) $('#' + navMap[view])?.classList.add('active');

    $$('.mbn-item').forEach(b => b.classList.remove('active'));
    $$('.mbn-item[data-view="' + view + '"]').forEach(b => b.classList.add('active'));

    // Afficher les boutons Sauvegarder/PDF uniquement sur l'éditeur
    // Sauvegarder / PDF / Annuler : éditeur seulement ; thème et déconnexion : partout
    $('#btnArchive')?.closest('.topbar-actions')?.querySelectorAll('.btn-top:not(.keep)').forEach(b => { b.style.display = (view === 'editor') ? '' : 'none'; });
    document.body.dataset.view = view;

    if (view === 'editor') renderPreview();
    if (view === 'history') renderHistory();
    if (view === 'clients') { renderClientsView(); populateClientDatalist(); }
    if (view === 'dashboard') renderDashboard();
    if (view === 'settings') populateSettingsPanel();

    updateBreadcrumb(view);
    updateWorkspaceHeader(view);

    // Bouton Retour : chaque changement d'écran ajoute une entrée d'historique
    if (!fromHistory && window.__pgHist && !(history.state && history.state.view === view)) {
      try { history.pushState({ pg: 'app', view: view }, ''); } catch (e) {}
    }
    document.getElementById('mobileBottomNav')?.classList.remove('nav-hidden');
    document.getElementById('mobileActionBar')?.classList.remove('nav-hidden');
  }

  function updateBreadcrumb(view) {
    view = view || state.currentView;
    const el = $('#bcCurrent');
    if (!el) return;
    const labels = {
      dashboard: 'Dashboard',
      editor: `${MODES[state.mode]?.label || 'Document'} — ${$('#docNumber')?.value || '…'}`,
      history: 'Historique',
      clients: 'Carnet clients',
      settings: 'Mon entreprise'
    };
    el.textContent = labels[view] || 'Document';
  }

  function updateWorkspaceHeader(view) {
    const title = $('#workspaceTitle');
    const subtitle = $('#workspaceSubtitle');
    const map = {
      dashboard: ['Dashboard de gestion', 'Vos indicateurs, vos clients et vos documents en un coup d’œil.'],
      editor: ['Création de document', 'Générez un devis ou une facture professionnelle en quelques clics.'],
      history: ['Historique intelligent', 'Filtrez, dupliquez et relancez vos documents en quelques secondes.'],
      clients: ['Carnet clients', 'Réutilisez vos contacts et gagnez en vitesse de saisie.'],
      settings: ['Mon entreprise', 'Configurez vos informations pour les réutiliser automatiquement.']
    };
    const [t, s] = map[view || state.currentView] || map.editor;
    if (title) title.textContent = t;
    if (subtitle) subtitle.textContent = s;
  }

  /* ============================================================
     UNDO / REDO
     ============================================================ */
  function snapshotState() {
    if (state._undoLock) return;
    const snap = collectData();
    state.undoStack.push(JSON.stringify(snap));
    if (state.undoStack.length > MAX_UNDO) state.undoStack.shift();
    state.redoStack = [];
    updateUndoRedoBtns();
  }

  function undo() {
    if (state.undoStack.length < 2) return;
    state.redoStack.push(state.undoStack.pop());
    const snap = state.undoStack[state.undoStack.length - 1];
    if (!snap) return;
    state._undoLock = true;
    applyData(JSON.parse(snap));
    state._undoLock = false;
    updateUndoRedoBtns();
    showAutosaveIndicator('saving');
    setTimeout(() => showAutosaveIndicator('saved'), 500);
  }

  function redo() {
    if (state.redoStack.length === 0) return;
    const snap = state.redoStack.pop();
    state.undoStack.push(snap);
    state._undoLock = true;
    applyData(JSON.parse(snap));
    state._undoLock = false;
    updateUndoRedoBtns();
  }

  function updateUndoRedoBtns() {
    const uBtn = $('#btnUndo');
    const rBtn = $('#btnRedo');
    if (uBtn) uBtn.disabled = state.undoStack.length < 2;
    if (rBtn) rBtn.disabled = state.redoStack.length === 0;
  }

  /* ============================================================
     AUTOSAVE INDICATOR
     ============================================================ */
  function showAutosaveIndicator(state_) {
    const dot  = $('#asiDot');
    const text = $('#asiText');
    if (!dot || !text) return;
    if (state_ === 'saving') {
      dot.className = 'asi-dot saving';
      text.textContent = 'Enregistrement…';
    } else if (state_ === 'saved') {
      dot.className = 'asi-dot saved';
      text.textContent = 'Sauvegardé';
      clearTimeout(state._asiTimer);
      state._asiTimer = setTimeout(() => {
        dot.className = 'asi-dot';
        text.textContent = '';
      }, 2500);
    }
  }

  /* ============================================================
     CRÉATION DE LIGNES
     ============================================================ */
  function createRow(item = {}) {
    const tr = document.createElement('tr');
    tr.dataset.rowId = item.id || uid();

    const makeTd = (cls = '') => { const td = document.createElement('td'); if (cls) td.className = cls; return td; };
    const makeInput = (type, cls, placeholder, value, field) => {
      const inp = document.createElement('input');
      inp.type = type;
      inp.className = cls;
      inp.placeholder = placeholder;
      inp.value = value;
      inp.dataset.field = field;
      if (type === 'number') { inp.min = '0'; inp.step = '1'; }
      return inp;
    };

    const tdDrag = makeTd('drag-handle');
    tdDrag.innerHTML = '<i class="fas fa-grip-vertical"></i>';
    tdDrag.setAttribute('title', 'Glisser pour réordonner');
    tr.appendChild(tdDrag);

    const tdD = makeTd('col-designation');
    const inpD = makeInput('text', 'item-input', 'Désignation du produit/service', item.designation || '', 'designation');
    inpD.setAttribute('list', 'itemDatalist');
    tdD.appendChild(inpD);
    tr.appendChild(tdD);

    const tdQ = makeTd('col-qty');
    tdQ.appendChild(makeInput('number', 'item-input num', '0', item.qty ?? 1, 'qty'));
    tr.appendChild(tdQ);

    const tdPv = makeTd('col-prev');
    tdPv.appendChild(makeInput('number', 'item-input num', '0', item.prev ?? 0, 'prev'));
    tr.appendChild(tdPv);

    const tdDl = makeTd('col-delivered');
    tdDl.appendChild(makeInput('number', 'item-input num', '0', item.delivered ?? item.qty ?? 1, 'delivered'));
    tr.appendChild(tdDl);

    tr.dataset.srcId = item.srcId || '';

    const tdP = makeTd('col-price');
    tdP.appendChild(makeInput('number', 'item-input num', '0', item.price ?? 0, 'price'));
    tr.appendChild(tdP);

    const tdT = makeTd('line-total-cell');
    tdT.textContent = fmt((item.qty ?? 1) * (item.price ?? 0));
    tr.appendChild(tdT);

    const tdA = makeTd('col-actions');
    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'remove-row-btn';
    btnDel.innerHTML = '<i class="fas fa-trash"></i>';
    btnDel.dataset.action = 'remove-row';
    btnDel.title = 'Supprimer la ligne';
    tdA.appendChild(btnDel);
    tr.appendChild(tdA);

    tr.draggable = true;
    tr.addEventListener('dragstart', onDragStart);
    tr.addEventListener('dragover',  onDragOver);
    tr.addEventListener('drop',      onDrop);
    tr.addEventListener('dragend',   onDragEnd);

    tr.querySelectorAll('input[type="number"]').forEach(i => { i.inputMode = 'decimal'; });
    return tr;
  }

  function addRow(item = {}, focus = false) {
    const body = $('#itemsBody');
    if (!body) return;
    const row = createRow({ id: uid(), qty: 1, price: 0, ...item });
    body.appendChild(row);
    if (focus) row.querySelector('.item-input')?.focus();
    recalculate();
    scheduleSave();
  }

  function ensureOneRow() {
    const body = $('#itemsBody');
    if (body && body.children.length === 0) addRow();
  }

  /* ============================================================
     DRAG & DROP
     ============================================================ */
  function onDragStart(e) {
    if (!e.target.closest('.drag-handle')) { e.preventDefault(); return; }
    state.draggedRow = this;
    e.dataTransfer.effectAllowed = 'move';
    requestAnimationFrame(() => this.classList.add('dragging'));
  }

  function onDragOver(e) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (!state.draggedRow || this === state.draggedRow || this.tagName !== 'TR') return;
    const rect = this.getBoundingClientRect();
    const isAfter = (e.clientY - rect.top) > rect.height / 2;
    this.parentNode.insertBefore(state.draggedRow, isAfter ? this.nextSibling : this);
  }

  function onDrop(e) { e.preventDefault(); recalculate(); scheduleSave(); }

  function onDragEnd() {
    if (state.draggedRow) state.draggedRow.classList.remove('dragging');
    state.draggedRow = null;
  }

  /* ============================================================
     CALCULS
     ============================================================ */
  function getRowValues() {
    const body = $('#itemsBody');
    if (!body) return [];
    return Array.from(body.rows).map(tr => ({
      designation: tr.querySelector('[data-field="designation"]')?.value || '',
      qty:   num(tr.querySelector('[data-field="qty"]')?.value),
      price: num(tr.querySelector('[data-field="price"]')?.value)
    }));
  }

  function recalculate() {
    const body = $('#itemsBody');
    if (!body) return;

    let subtotal = 0;
    for (const tr of body.rows) {
      const q = num(tr.querySelector('[data-field="qty"]')?.value);
      const p = num(tr.querySelector('[data-field="price"]')?.value);
      const lt = q * p;
      const cell = tr.querySelector('.line-total-cell');
      if (state.mode === 'bordereau') {      // bordereau : la dernière colonne = reste à livrer
        const pv = num(tr.querySelector('[data-field="prev"]')?.value), dl = num(tr.querySelector('[data-field="delivered"]')?.value);
        if (cell) cell.textContent = fmt(Math.max(0, q - pv - dl));
        continue;
      }
      subtotal += lt;
      if (cell) cell.textContent = fmt(lt);
    }

    const curr        = $('#currency')?.value || state.settings?.defaultCurrency || 'CFA';
    const discountOn  = $('#discountEnabled')?.checked || false;
    const discountRate = discountOn ? num($('#discountRate')?.value) : 0;
    const discount    = subtotal * discountRate / 100;
    const afterDiscount = subtotal - discount;
    const vatOn       = $('#vatEnabled')?.checked || false;
    const vatRate     = vatOn ? num($('#vatRate')?.value) : 0;
    const tax         = afterDiscount * vatRate / 100;
    const total       = afterDiscount + tax;

    if ($('#discountRateDisplay')) $('#discountRateDisplay').textContent = discountRate;
    const dic = $('#discountInputContainer');
    if (dic) dic.style.display = discountOn ? 'flex' : 'none';
    const dr = $('#discountRow');
    if (dr) dr.style.display = discountOn ? '' : 'none';

    if ($('#vatRateDisplay')) $('#vatRateDisplay').textContent = vatRate;
    const vic = $('#vatInputContainer');
    if (vic) vic.style.display = vatOn ? 'flex' : 'none';
    const vr = $('#vatRow');
    if (vr) vr.style.display = vatOn ? '' : 'none';

    const set = (id, v) => { const el = $('#' + id); if (el) el.textContent = fmt(v); };
    set('subtotal',      subtotal);
    set('totalDiscount', discount);
    set('totalTax',      tax);
    set('grandTotal',    total);

    const depOn   = $('#depositEnabled')?.checked || false;
    const depRate = depOn ? Math.min(100, num($('#depositRate')?.value)) : 0;
    const deposit = total * depRate / 100;
    const depBox = $('#depositInputContainer'); if (depBox) depBox.style.display = depOn ? 'flex' : 'none';
    const depRow = $('#depositRow');            if (depRow) depRow.style.display = depOn ? '' : 'none';
    const depRem = $('#depositRemainRow');      if (depRem) depRem.style.display = depOn ? '' : 'none';
    if ($('#depositRateDisplay')) $('#depositRateDisplay').textContent = depRate;
    set('depositAmount', deposit);
    set('depositRemain', total - deposit);

    if ($('#bannerGrandTotal')) $('#bannerGrandTotal').textContent = `${fmt(total)} ${curr}`;
    if ($('#bannerDocNumber')) $('#bannerDocNumber').textContent = $('#docNumber')?.value || '—';

    $$('.curr').forEach(el => { el.textContent = curr; });
    renderPreview();
  }

  /* ============================================================
     COLLECTE DES DONNÉES
     ============================================================ */
  function collectData() {
    const rows = [];
    const body = $('#itemsBody');
    if (body) {
      for (const tr of body.rows) {
        rows.push({
          id:          tr.dataset.rowId,
          designation: tr.querySelector('[data-field="designation"]')?.value || '',
          qty:         num(tr.querySelector('[data-field="qty"]')?.value),
          price:       num(tr.querySelector('[data-field="price"]')?.value),
          prev:        num(tr.querySelector('[data-field="prev"]')?.value),
          delivered:   num(tr.querySelector('[data-field="delivered"]')?.value),
          srcId:       tr.dataset.srcId || ''
        });
      }
    }

    return {
      id:           state.draftId,
      mode:         state.mode,
      docStatus:    state.docStatus || 'draft',
      docNumber:    $('#docNumber')?.value    || '',
      docDate:      $('#docDate')?.value      || todayISO(),
      docValidity:  $('#docValidity')?.value  || '',
      currency:     $('#currency')?.value || state.settings?.defaultCurrency || 'CFA',
      vatEnabled:   $('#vatEnabled')?.checked ?? true,
      vatRate:      num($('#vatRate')?.value, 0),
      discountEnabled: $('#discountEnabled')?.checked || false,
      discountRate:    num($('#discountRate')?.value, 0),
      depositEnabled:  $('#depositEnabled')?.checked || false,
      depositRate:     num($('#depositRate')?.value, 0),
      notes:        $('#docNotes')?.value     || '',
      blRef:        $('#blRef')?.value        || '',
      refDoc:       state.refDoc || null,
      deliveryAddress: $('#deliveryAddress')?.value || '',
      carrier:      $('#carrier')?.value      || '',
      placeOfIssue: $('#placeOfIssue')?.value || '',
      signatoryName: $('#signatoryName')?.value || '',
      signatoryRole: $('#signatoryRole')?.value || '',
      emitter: {
        name:    $('#emitterName')?.value    || '',
        address: $('#emitterAddress')?.value || '',
        extra:   $('#emitterExtra')?.value   || '',
        tel:     $('#emitterTel')?.value     || '',
        email:   $('#emitterEmail')?.value   || ''
      },
      client: {
        name:    $('#clientName')?.value    || '',
        address: $('#clientAddress')?.value || '',
        extra:   $('#clientExtra')?.value   || '',
        siret:   $('#clientSiret')?.value   || '',
        tel:     $('#clientTel')?.value     || '',
        email:   $('#clientEmail')?.value   || ''
      },
      logo:     state.logoDataURL   || null,
      sigImg:   state.sigImgDataURL || null,
      items:    rows,
      updatedAt: new Date().toISOString()
    };
  }

  function applyData(data) {
    if (!data) return;
    if (data.mode === 'proforma') data = { ...data, mode: 'devis' };   // Pro Forma = Devis
    state.draftId      = data.id       || uid();
    state.logoDataURL  = data.logo     || state.settings?.logo      || null;
    state.sigImgDataURL = data.sigImg  || state.settings?.signature || null;

    const set = (id, val) => { const el = $(id); if (el) el.value = val || ''; };
    set('#emitterName',    data.emitter?.name);
    set('#emitterAddress', data.emitter?.address);
    set('#emitterExtra',   data.emitter?.extra);
    set('#emitterTel',     data.emitter?.tel);
    set('#emitterEmail',   data.emitter?.email);
    set('#clientName',    data.client?.name);
    set('#clientAddress', data.client?.address);
    set('#clientExtra',   data.client?.extra);
    set('#clientSiret',   data.client?.siret);
    set('#clientTel',     data.client?.tel);
    set('#clientEmail',   data.client?.email);
    set('#docNumber',    data.docNumber);
    set('#docDate',      data.docDate || todayISO());
    set('#docValidity',  data.docValidity);
    set('#blRef',           data.blRef);
    set('#deliveryAddress', data.deliveryAddress);
    set('#carrier',         data.carrier);
    state.refDoc = data.refDoc || null;
    set('#currency',     data.currency || 'CFA');
    set('#placeOfIssue', data.placeOfIssue);
    set('#docNotes',     data.notes);
    set('#signatoryName', data.signatoryName);
    const sr = $('#signatoryRole');
    if (sr) sr.value = data.signatoryRole || '';

    const ve = $('#vatEnabled');      if (ve) ve.checked  = data.vatEnabled !== false;
    const vr = $('#vatRate');         if (vr) vr.value    = data.vatRate ?? 18;
    const de = $('#discountEnabled'); if (de) de.checked  = data.discountEnabled || false;
    const dr = $('#discountRate');    if (dr) dr.value    = data.discountRate ?? 0;
    const dpe = $('#depositEnabled'); if (dpe) dpe.checked = data.depositEnabled || false;
    const dpr = $('#depositRate');    if (dpr) dpr.value   = data.depositRate ?? 30;

    const lp = $('#logoPreview'), lph = $('#logoPlaceholder');
    if (data.logo && lp && lph) { lp.src = data.logo; lp.style.display = 'block'; lph.style.display = 'none'; }
    else if (lp && lph)         { lp.style.display = 'none'; lph.style.display = 'flex'; }

    const sp = $('#sigImgPreview'), sph = $('#sigUploadPlaceholder'), scb = $('#btnClearSig');
    if (data.sigImg && sp && sph) {
      sp.src = data.sigImg; sp.style.display = 'block'; sph.style.display = 'none';
      if (scb) scb.style.display = 'flex';
    } else if (sp && sph) {
      sp.src = ''; sp.style.display = 'none'; sph.style.display = 'flex';
      if (scb) scb.style.display = 'none';
    }

    const body = $('#itemsBody');
    if (body) {
      body.innerHTML = '';
      if (Array.isArray(data.items) && data.items.length) {
        data.items.forEach(it => body.appendChild(createRow({ ...it, designation: it.designation || it.description || '' })));
      } else { addRow(); }
    }

    setMode(data.mode || 'devis');
    setStatus(data.docStatus || 'draft');
    recalculate();
    populateClientDatalist();
    populateItemDatalist();
  }

  /* ============================================================
     SAUVEGARDE BROUILLON
     ============================================================ */
  function saveDraft() {
    safeSet(STORAGE_KEYS.draft, JSON.stringify(slimImages(collectData())));
  }

  function renderPreview() {
    const el = $('#a4Preview'); if (!el) return;
    const d = collectData(), s = state.settings || {}, curr = d.currency || 'CFA';
    const sub = d.items.reduce((t, i) => t + i.qty * i.price, 0);
    const disc = d.discountEnabled ? sub * d.discountRate / 100 : 0;
    const tax = d.vatEnabled ? (sub - disc) * d.vatRate / 100 : 0;
    const dep = d.depositEnabled ? (sub - disc + tax) * Math.min(100, d.depositRate) / 100 : 0;
    const e = escHtml, label = MODES[d.mode]?.label || 'DEVIS';
    const rows = d.items.map(i => `<tr><td>${e(i.designation) || '—'}</td><td>${fmt(i.qty)}</td><td class="r">${fmt(i.price)}</td><td class="r">${fmt(i.qty * i.price)}</td></tr>`).join('');
    const ids = [s.ifu && `IFU : ${e(s.ifu)}`, s.rccm && `RCCM : ${e(s.rccm)}`].filter(Boolean).join(' · ');
    const tplP = s.pdfTemplate || 'classic';
    const a4 = el.parentElement;
    if (a4) { a4.className = 'a4 t-' + tplP; a4.style.setProperty('--acc', tplP === 'sobre' ? '#2d3748' : (s.accentColor || '#047857')); }
    if (d.mode === 'bordereau') {
      const restOf = i => Math.max(0, num(i.qty) - num(i.prev) - num(i.delivered));
      const rowsBl = d.items.map(i => `<tr><td>${e(i.designation) || '—'}</td><td class="r">${fmt(i.qty)}</td><td class="r">${fmt(i.prev)}</td><td class="r">${fmt(i.delivered)}</td><td class="r">${fmt(restOf(i))}</td></tr>`).join('');
      const idsBl = [s.ifu && `IFU : ${e(s.ifu)}`, s.rccm && `RCCM : ${e(s.rccm)}`].filter(Boolean).join(' · ');
      el.innerHTML = `<div class="pv-head"><div>${d.logo ? `<img src="${d.logo}" alt="" style="height:7cqw;margin-bottom:1cqw">` : ''}<div class="pv-co">${e(d.emitter.name) || 'Votre entreprise'}</div><div class="pv-sub">${e([d.emitter.address, d.emitter.tel, d.emitter.email].filter(Boolean).join(' · '))}</div></div><div><div class="pv-title" style="font-size:1.7em">BORDEREAU DE LIVRAISON</div><div class="pv-sub" style="text-align:right">N° ${e(d.docNumber) || '—'}<br>${localDate(d.docDate)}${d.blRef ? '<br>Réf. ' + e(d.blRef) : ''}</div></div></div>
<div class="pv-bar"></div>
<div class="pv-two"><div class="pv-cli"><small>CLIENT</small><b>${e(d.client.name) || 'Client non renseigné'}</b><div class="pv-sub">${e([d.client.address, d.client.tel].filter(Boolean).join(' · '))}</div></div><div class="pv-cli"><small>LIVRAISON</small><b>${e(d.deliveryAddress || d.client.address) || '—'}</b><div class="pv-sub">${d.carrier ? 'Livreur : ' + e(d.carrier) : ''}</div></div></div>
<table><tr><th>Désignation</th><th class="r">Cmd</th><th class="r">Déjà</th><th class="r">Livré</th><th class="r">Reste</th></tr>${rowsBl}</table>
${d.notes ? `<div style="margin-top:3cqw;white-space:pre-line"><b>Observations</b><br>${e(d.notes)}</div>` : ''}
<div class="pv-sigs"><div><b>LE LIVREUR</b><span>Signature</span></div><div><b>LE CLIENT — REÇU PAR</b><span>Nom, date, signature</span></div></div>
<div class="pv-foot"><span></span><span>${idsBl}</span></div>`;
      return;
    }
    const wordsHtml = (s.amountWords !== false && sub - disc + tax > 0) ? `<div class="pv-words">${e(montantPhrase(sub - disc + tax, curr, d.mode))}</div>` : '';
    const payHtml = (s.paymentDetails || '').trim() ? `<div class="pv-pay"><b>MODES DE PAIEMENT</b><br>${e(s.paymentDetails.trim()).replace(/\n/g, '<br>')}</div>` : '';
    el.innerHTML = `<div class="pv-head"><div>${d.logo ? `<img src="${d.logo}" alt="" style="height:7cqw;margin-bottom:1cqw">` : ''}<div class="pv-co">${e(d.emitter.name) || 'Votre entreprise'}</div><div class="pv-sub">${e([d.emitter.address, d.emitter.tel, d.emitter.email].filter(Boolean).join(' · '))}</div></div><div><div class="pv-title">${label}</div><div class="pv-sub" style="text-align:right">N° ${e(d.docNumber) || '—'}<br>${localDate(d.docDate)}</div></div></div>
<div class="pv-bar"></div><div class="pv-cli"><small>CLIENT</small><b>${e(d.client.name) || 'Client non renseigné'}</b><div class="pv-sub">${e([d.client.address, d.client.tel, d.client.email].filter(Boolean).join(' · '))}</div></div>
<table><tr><th>Description</th><th>Qté</th><th style="text-align:right">PU</th><th style="text-align:right">Total HT</th></tr>${rows}</table>
<div class="pv-tot"><div><span>Total HT</span><span class="r">${fmt(sub)}</span></div>${disc ? `<div><span>Remise (${d.discountRate}%)</span><span class="r">−${fmt(disc)}</span></div>` : ''}${d.vatEnabled ? `<div><span>TVA (${d.vatRate}%)</span><span class="r">${fmt(tax)}</span></div>` : ''}<div class="pv-ttc"><b>Total TTC</b><b class="r">${fmt(sub - disc + tax)} ${e(curr)}</b></div>${dep ? `<div><span>Acompte (${d.depositRate}%)</span><span class="r">${fmt(dep)}</span></div><div><span>Reste à payer</span><span class="r">${fmt(sub - disc + tax - dep)}</span></div>` : ''}</div>
${wordsHtml}${payHtml}${d.notes ? `<div style="margin-top:3cqw;white-space:pre-line"><b>Conditions</b><br>${e(d.notes)}</div>` : ''}
<div class="pv-foot"><div class="pv-sig">${d.sigImg ? `<img src="${d.sigImg}" alt="Signature">` : ''}${e(d.signatoryName) || 'Cachet et signature'}</div><span>${ids}</span></div>`;
  }

  function scheduleSave() {
    renderPreview();
    showAutosaveIndicator('saving');
    clearTimeout(state._saveTimer);
    state._saveTimer = setTimeout(() => {
      saveDraft();
      showAutosaveIndicator('saved');
      snapshotState();
    }, 700);
  }

  function loadDraft() {
    const raw = localStorage.getItem(STORAGE_KEYS.draft);
    if (!raw) { resetToNew(); return; }
    try   { applyData(JSON.parse(raw)); applySettingsToEditor(true); }
    catch { resetToNew(); }
  }

  function resetToNew(clearEmitter = false, prefillClient = null) {
    state.draftId = uid();
    state.docStatus = 'draft';
    state.sigImgDataURL = null;

    if (clearEmitter) {
      ['#emitterName','#emitterAddress','#emitterExtra','#emitterTel','#emitterEmail']
        .forEach(id => { const el = $(id); if (el) el.value = ''; });
      state.logoDataURL = null;
      const lp = $('#logoPreview'), lph = $('#logoPlaceholder');
      if (lp) lp.style.display = 'none';
      if (lph) lph.style.display = 'flex';
    }

    if (!prefillClient) {
      ['#clientName','#clientAddress','#clientExtra','#clientSiret','#clientTel','#clientEmail']
        .forEach(id => { const el = $(id); if (el) el.value = ''; });
    } else {
      fillClientFields(prefillClient);
    }

    const d = $('#docDate');     if (d) d.value = todayISO();
    const v = $('#docValidity'); if (v) v.value = '';
    ['#blRef', '#deliveryAddress', '#carrier'].forEach(i => { const el = $(i); if (el) el.value = ''; });
    state.refDoc = null;
    const n = $('#docNotes');    if (n) n.value = '';
    const p = $('#placeOfIssue'); if (p) p.value = '';
    const sn = $('#signatoryName'); if (sn) sn.value = '';
    const sr = $('#signatoryRole'); if (sr) sr.value = '';
    const ve = $('#vatEnabled'); if (ve) ve.checked = true;
    const vr = $('#vatRate');    if (vr) vr.value = state.settings?.vatRate || 18;
    const de = $('#discountEnabled'); if (de) de.checked = false;
    const dr = $('#discountRate');    if (dr) dr.value = 0;
    const dpe = $('#depositEnabled'); if (dpe) dpe.checked = false;
    const dpr = $('#depositRate');    if (dpr) dpr.value = 30;

    const sp = $('#sigImgPreview'), sph = $('#sigUploadPlaceholder'), scb = $('#btnClearSig');
    if (sp)  sp.style.display  = 'none';
    if (sph) sph.style.display = 'flex';
    if (scb) scb.style.display = 'none';

    const newNumber = peekNextNumber(state.mode || 'devis');
    const dn = $('#docNumber'); if (dn) dn.value = newNumber;

    const body = $('#itemsBody');
    if (body) { body.innerHTML = ''; addRow(); }

    setMode(state.mode || 'devis');
    setStatus('draft');
    recalculate();
    saveDraft();
    updateBreadcrumb();
    state.undoStack = [];
    state.redoStack = [];
    updateUndoRedoBtns();
    
    // Appliquer les paramètres entreprise
    applySettingsToEditor();
  }

  /* ============================================================
     DUPLICATION
     ============================================================ */
  function duplicateDocument() {
    const data   = collectData();
    data.id      = uid();
    data.docNumber = peekNextNumber(data.mode);
    data.docDate = todayISO();
    data.docStatus = 'draft';
    data.savedAt = null;
    applyData(data);
    switchView('editor');
    toast(`Document dupliqué → ${data.docNumber}`, 'success');
    scheduleSave();
  }

  /* ============================================================
     HISTORIQUE
     ============================================================ */
  function historyKey() {
    return state.currentUser ? `pg_history.v7.${state.currentUser.id}` : 'pg_history.v7.anon';
  }

  function getHistory() {
    try { return (JSON.parse(localStorage.getItem(historyKey())) || []).map(d => d && d.mode === 'proforma' ? { ...d, mode: 'devis' } : d); }
    catch { return []; }
  }

  function saveHistory(hist) {
    safeSet(historyKey(), JSON.stringify(hist.slice(0, 100)));
  }

  async function archiveDocument() {
    const data  = slimImages(collectData());
    if (data.mode === 'bordereau') { data.docStatus = blAutoStatus(data); setStatus(data.docStatus); }
    data.savedAt = new Date().toISOString();
    const hist   = getHistory();
    const dupIdx = hist.findIndex(it => it.docNumber === data.docNumber && it.mode === data.mode);
    const isNew  = dupIdx < 0;
    if (isNew && state.currentUser && state.docCount + pendingNew() >= state.docLimit) {
      showLimitModal();
      return;
    }
    if (isNew && data.docNumber === peekNextNumber(data.mode)) consumeNextNumber(data.mode);

    if (dupIdx >= 0) { hist[dupIdx] = data; }
    else             { hist.unshift(data); }
    saveHistory(hist);
    updateHistoryBadge();
    populateClientDatalist();

    if (state.currentUser) {
      const res = await syncDocumentToSupabase(data, isNew);
      if (res === 'inactive') {
        saveHistory(getHistory().filter(it => !(it.docNumber === data.docNumber && it.mode === data.mode)));
        updateHistoryBadge(); refreshAccess(); return;
      }
      if (res === 'limit') {
        saveHistory(getHistory().filter(it => !(it.docNumber === data.docNumber && it.mode === data.mode)));
        updateHistoryBadge();
        showLimitModal();
        return;
      }
      if (res === 'error') {            // hors ligne ou réseau instable : enregistré ici, envoyé plus tard
        queueDoc(data, isNew);
        toast(navigator.onLine ? 'Enregistré sur cet appareil — nouvel essai de synchronisation bientôt' : 'Enregistré hors ligne ✓ — synchronisation dès le retour du réseau', 'info', 4500);
        return;
      }
      const q = getQueue(); if (q[docKey(data)]) { delete q[docKey(data)]; setQueue(q); updateNetBadge(); }
    }

    toast('Document sauvegardé ✓', 'success');
  }

  function updateHistoryBadge() {
    const badge = $('#historyBadgeCount');
    if (!badge) return;
    const count = getHistory().length;
    badge.textContent = count > 0 ? String(count) : '';
  }

  function renderHistory() {
    const grid = $('#historyList');
    if (!grid) return;

    const q          = ($('#historySearch')?.value || '').toLowerCase();
    const typeFilter = $('#filterType')?.value  || '';
    const statFilter = $('#filterStatus')?.value || '';

    const hist = getHistory().filter(it => {
      const matchQ    = !q || (it.client?.name || '').toLowerCase().includes(q) || (it.docNumber || '').toLowerCase().includes(q);
      const matchType = !typeFilter || it.mode === typeFilter;
      const matchStat = !statFilter || it.docStatus === statFilter;
      return matchQ && matchType && matchStat;
    });

    grid.innerHTML = '';

    if (hist.length === 0) {
      grid.innerHTML = `<div class="history-empty">
        <i class="fas fa-folder-open"></i>
        ${q || typeFilter || statFilter ? 'Aucun document ne correspond aux filtres' : 'Aucun document sauvegardé'}
      </div>`;
      return;
    }

    hist.forEach((item, idx) => {
      const ttc       = computeTTC(item);
      const savedDate = item.savedAt ? new Date(item.savedAt).toLocaleDateString('fr-FR') : '—';
      const modeLabel = MODES[item.mode]?.label || 'DEVIS';
      const st        = STATUS_LABELS[item.docStatus] || STATUS_LABELS.draft;
      const validity  = item.docValidity;
      const daysLeft  = validity ? daysUntil(validity) : null;

      let expiryWarning = '';
      if (daysLeft !== null && daysLeft >= 0 && daysLeft <= 7 && item.mode !== 'facture') {
        expiryWarning = `<div class="hc-meta-item" style="color:var(--warning)"><i class="fas fa-exclamation-triangle"></i> Expire dans ${daysLeft}j</div>`;
      }

      const card = document.createElement('div');
      card.className = 'history-card';
      card.innerHTML = `
        <div class="hc-top">
          <div class="hc-badges">
            <span class="hc-type-badge">${modeLabel}</span>
            <span class="hc-status-badge ${st.cls}">${st.icon} ${st.label}</span>
          </div>
        </div>
        <div class="hc-number">${escHtml(item.docNumber || 'Sans numéro')}</div>
        <div class="hc-client"><i class="fas fa-user"></i> ${escHtml(item.client?.name || 'Client non renseigné')}</div>
        <div class="hc-meta">
          <div class="hc-meta-item"><i class="fas fa-calendar-alt"></i> ${escHtml(item.docDate || '—')}</div>
          <div class="hc-meta-item"><i class="fas fa-clock"></i> ${savedDate}</div>
          ${expiryWarning}
        </div>
        ${item.mode === 'bordereau'
          ? `<div class="hc-meta-item" style="margin:.2rem 0">${item.blRef ? '🔗 Réf. ' + escHtml(item.blRef) : ''}</div><div class="hc-amount">${fmt((item.items || []).reduce((t, it) => t + num(it.prev) + num(it.delivered), 0))} / ${fmt((item.items || []).reduce((t, it) => t + num(it.qty), 0))} articles livrés</div>`
          : `${(() => { const p = deliveryProgress(item); return p ? `<div class="hc-meta-item" style="margin:.2rem 0">📦 Livré ${fmt(p.delivered)} / ${fmt(p.ordered)} · ${p.count} bordereau${p.count > 1 ? 'x' : ''}</div>` : ''; })()}<div class="hc-amount">${fmt(ttc)} ${item.currency || 'CFA'} TTC</div>`}
        <div class="hc-actions">
          <button class="hc-btn hc-btn-load" data-id="${item.id}"><i class="fas fa-folder-open"></i> Charger</button>
          <button class="hc-btn hc-btn-dup"  data-id="${item.id}"><i class="fas fa-copy"></i> Dupliquer</button>
          <button class="hc-btn hc-btn-pdf"  data-id="${item.id}"><i class="fas fa-file-pdf"></i></button>
          ${item.mode !== 'bordereau' ? `<button class="hc-btn hc-btn-bl" data-id="${item.id}" title="Créer un bordereau de livraison"><i class="fas fa-truck"></i></button>` : ''}
          <button class="hc-btn hc-btn-wa"   data-id="${item.id}" title="Envoyer par WhatsApp"><i class="fab fa-whatsapp"></i></button>
          <button class="hc-btn hc-btn-del"  data-id="${item.id}"><i class="fas fa-trash"></i></button>
        </div>`;
      grid.appendChild(card);
    });

    grid.onclick = (e) => {
      const loadBtn = e.target.closest('.hc-btn-load');
      const dupBtn  = e.target.closest('.hc-btn-dup');
      const pdfBtn  = e.target.closest('.hc-btn-pdf');
      const waBtn   = e.target.closest('.hc-btn-wa');
      const blBtn   = e.target.closest('.hc-btn-bl');
      const delBtn  = e.target.closest('.hc-btn-del');

      if (loadBtn) {
        const h = getHistory().find(d => d.id === loadBtn.dataset.id);
        if (h && confirm('Charger ce document ? Le brouillon actuel sera écrasé.')) {
          applyData(h);
          switchView('editor');
          toast('Document chargé', 'success');
        }
      }
      if (dupBtn) {
        const h = getHistory().find(d => d.id === dupBtn.dataset.id);
        if (h) { applyData(h); duplicateDocument(); }
      }
      if (pdfBtn) {
        const h = getHistory().find(d => d.id === pdfBtn.dataset.id);
        if (h) { applyData(h); switchView('editor'); setTimeout(exportPDF, 200); }
      }
      if (blBtn) {
        const src = getHistory().find(d => d.id === blBtn.dataset.id);
        if (src) createDeliveryFrom(src);
      }
      if (waBtn) {
        const h = getHistory().find(d => d.id === waBtn.dataset.id);
        if (h) { applyData(h); switchView('editor'); setTimeout(sendWhatsApp, 200); }
      }
      if (delBtn) {
        const h = getHistory();
        const idx = h.findIndex(d => d.id === delBtn.dataset.id);
        if (idx >= 0 && confirm(`Supprimer "${h[idx].docNumber || 'ce document'}" ?`)) {
          const deleted = h[idx];
          h.splice(idx, 1);
          saveHistory(h);
          updateHistoryBadge();
          renderHistory();
          toast('Document supprimé', 'warning');
          deleteDocFromSupabase(deleted.docNumber, deleted.mode);
        }
      }
    };
  }

  function computeTTC(data) {
    if (!data?.items || data.mode === 'bordereau') return 0;   // un bordereau n'a pas de montant
    const sub  = data.items.reduce((s, it) => s + num(it.qty) * num(it.price), 0);
    const disc = data.discountEnabled ? sub * num(data.discountRate) / 100 : 0;
    const after = sub - disc;
    const tax  = (data.vatEnabled !== false) ? after * num(data.vatRate) / 100 : 0;
    return after + tax;
  }

  /* ============================================================
     RAPPELS EXPIRATION
     ============================================================ */
  function checkExpiringDocs() {
    if (!state.settings?.reminders) return;
    const hist = getHistory();
    const expiring = hist.filter(d => {
      if (!d.docValidity || d.mode === 'facture') return false;
      const days = daysUntil(d.docValidity);
      return days !== null && days >= 0 && days <= 7 && d.docStatus !== 'accepted' && d.docStatus !== 'invoiced' && d.docStatus !== 'paid';
    });
    if (expiring.length === 0) return;
    const first = expiring[0];
    const days  = daysUntil(first.docValidity);
    const banner = $('#reminderBanner');
    const text   = $('#reminderBannerText');
    if (banner && text) {
      text.textContent = `⚠️ ${expiring.length} devis expire${expiring.length > 1 ? 'nt' : ''} bientôt — "${first.docNumber}" expire dans ${days} jour${days !== 1 ? 's' : ''}`;
      banner.style.display = 'flex';
    }
  }

  /* ============================================================
     EXPORT PDF — PREMIUM
     ============================================================ */
  // Numéro de téléphone → format WhatsApp (indicatif sans « + »), Bénin par défaut
  function waPhone(raw) {
    const t = String(raw || '').trim(); if (!t) return '';
    const digits = t.replace(/\D/g, '');
    if (t.startsWith('+')) return digits;
    if (digits.startsWith('00')) return digits.slice(2);
    if (digits.startsWith('229')) return digits;
    if (digits.length === 10 && digits.startsWith('01')) return '229' + digits;   // format béninois à 10 chiffres
    if (digits.length === 8) return '22901' + digits;                             // ancien format à 8 chiffres
    return digits;
  }

  async function sendWhatsApp() {
    const res = await exportPDF({ returnBlob: true });
    if (!res) return;
    const d = collectData();
    const label = state.mode === 'facture' ? 'facture' : (state.mode === 'bordereau' ? 'bordereau de livraison' : 'devis');
    const company = d.emitter?.name || state.settings?.companyName || '';
    const text = `Bonjour${d.client?.name ? ' ' + d.client.name : ''},\n\nVeuillez trouver ci-joint votre ${label} n° ${d.docNumber}${state.mode === 'bordereau' ? (d.blRef ? ' (' + d.blRef + ')' : '') : ' d\'un montant de ' + fmt(computeTTC(d)) + ' ' + (d.currency || 'CFA')}.\n\nCordialement,${company ? '\n' + company : ''}`;
    const markSent = () => {
      const st = $('#docStatus');
      if (state.mode !== 'bordereau' && st && st.value === 'draft') { st.value = 'sent'; st.dispatchEvent(new Event('change', { bubbles: true })); }
      scheduleSave();
    };
    // 0) Application Android : feuille de partage du téléphone (WhatsApp, Drive, e-mail…)
    if (isNative()) {
      try { await nativeShareFile(res.blob, res.filename, text); markSent(); toast('Document partagé ✓', 'success'); }
      catch (e) { if (!/cancel/i.test(String((e && e.message) || e))) toast('Partage impossible : ' + ((e && e.message) || e), 'error', 6000); }
      return;
    }
    // 1) Mobile : la feuille de partage native envoie le PDF directement dans WhatsApp
    try {
      const file = new File([res.blob], res.filename, { type: 'application/pdf' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], text, title: res.filename });
        markSent(); toast('Document partagé ✓', 'success'); return;
      }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    // 2) Ordinateur : on télécharge le PDF et on ouvre WhatsApp avec le message prêt
    const url = URL.createObjectURL(res.blob);
    const a = document.createElement('a'); a.href = url; a.download = res.filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    window.open(`https://wa.me/${waPhone($('#clientTel')?.value)}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
    markSent(); toast('PDF téléchargé : joignez-le dans la conversation WhatsApp', 'info', 6000);
  }

  // Livraison du PDF : retour du fichier, partage natif (Android) ou téléchargement
  async function deliverPdf(doc, filename, returnBlob) {
    if (returnBlob) return { blob: doc.output('blob'), filename };
    if (isNative()) {
      try { await nativeShareFile(doc.output('blob'), filename); toast('PDF prêt ✓', 'success'); }
      catch (e) { if (!/cancel/i.test(String((e && e.message) || e))) toast('Impossible d\'ouvrir le PDF : ' + ((e && e.message) || e), 'error', 6000); }
      return null;
    }
    doc.save(filename); toast('PDF généré ✓', 'success'); return null;
  }

  async function exportBordereauPDF(returnBlob) {
    try {
      const d = collectData(), s = state.settings || {};
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ unit: 'mm', format: 'a4' });
      const pw = 210, ml = 15, mr = 15, cw = pw - ml - mr;
      const tpl = s.pdfTemplate || 'classic';
      const ACC = tpl === 'sobre' ? [45, 55, 72] : hexToRgb(s.accentColor);
      const tint = k => ACC.map(v => Math.round(v + (255 - v) * k));
      const GRAY = [100, 116, 139], DARK = [15, 23, 42], LINE = [203, 213, 225], WHITE = [255, 255, 255];
      const sf = (st, sz) => { doc.setFont('helvetica', st); doc.setFontSize(sz); };
      const sc = c => doc.setTextColor(c[0], c[1], c[2]);
      const fc = c => doc.setFillColor(c[0], c[1], c[2]);
      const dc = (c, w) => { doc.setDrawColor(c[0], c[1], c[2]); doc.setLineWidth(w); };
      const modern = tpl === 'modern';
      const items = d.items || [];
      const rest = it => Math.max(0, num(it.qty) - num(it.prev) - num(it.delivered));

      // --- En-tête : logo + coordonnées ---
      let y = 12;
      if (modern) { fc(ACC); doc.rect(0, 0, pw, 33, 'F'); }
      let logoW = 0;
      if (state.logoDataURL) {
        try {
          const ip = doc.getImageProperties(state.logoDataURL), k = Math.min(32 / ip.width, 20 / ip.height);
          doc.addImage(state.logoDataURL, state.logoDataURL.startsWith('data:image/png') ? 'PNG' : 'JPEG', ml, y, ip.width * k, ip.height * k, undefined, 'FAST');
          logoW = ip.width * k + 6;
        } catch (_) {}
      }
      const tx = ml + logoW;
      sf('bold', 13); sc(modern ? WHITE : ACC);
      doc.text(d.emitter?.name || s.companyName || 'Votre entreprise', tx, y + 5);
      sf('normal', 8); sc(modern ? [225, 242, 236] : GRAY);
      const coords = [d.emitter?.tel ? 'Tél. ' + d.emitter.tel : '', d.emitter?.email, [d.emitter?.address, d.emitter?.extra].filter(Boolean).join(', ')].filter(Boolean);
      let cy = y + 10; coords.forEach(l => { doc.text(l, tx, cy); cy += 4; });
      y = Math.max(y + 22, cy + 2) + (modern ? 14 : 8);

      // --- Titre + numéro ---
      sf('bold', 19); sc(DARK); doc.text('BORDEREAU DE LIVRAISON', ml, y);
      dc(ACC, 1.2); doc.line(ml, y + 2.5, ml + 34, y + 2.5);
      const bx = pw - mr - 66;
      dc(LINE, 0.3); doc.roundedRect(bx, y - 9, 66, d.blRef ? 24 : 18, 3, 3, 'S');
      sf('bold', 7); sc(GRAY); doc.text('N° DU BORDEREAU', bx + 4, y - 4);
      sf('bold', 10); sc(DARK); doc.text(d.docNumber || '—', bx + 4, y + 1);
      sf('normal', 8); sc(GRAY); doc.text('Date : ' + localDate(d.docDate), bx + 4, y + 6);
      if (d.blRef) { sf('normal', 8); sc(ACC); doc.text('Réf. : ' + d.blRef, bx + 4, y + 11); }
      y += 15;

      // --- Client / Livraison ---
      const bw = (cw - 6) / 2, bh = 30;
      const box = (x, label, lines) => {
        dc(LINE, 0.3); fc([248, 250, 252]); doc.roundedRect(x, y, bw, bh, 3, 3, 'FD');
        sf('bold', 7); sc(ACC); doc.text(label, x + 4, y + 6);
        sf('bold', 9.5); sc(DARK); doc.text(doc.splitTextToSize(lines[0] || '—', bw - 8)[0], x + 4, y + 12);
        sf('normal', 8.5); sc(GRAY);
        lines.slice(1).filter(Boolean).slice(0, 3).forEach((l, i) => doc.text(doc.splitTextToSize(l, bw - 8)[0], x + 4, y + 17.5 + i * 4.5));
      };
      box(ml, 'CLIENT', [d.client?.name, [d.client?.address, d.client?.extra].filter(Boolean).join(', '), d.client?.tel ? 'Tél. ' + d.client.tel : '', d.client?.email]);
      box(ml + bw + 6, 'LIVRAISON', [d.deliveryAddress || d.client?.address, d.carrier ? 'Livreur / transporteur : ' + d.carrier : '']);
      y += bh + 8;

      // --- Tableau des articles ---
      const sum = f => items.reduce((t, it) => t + f(it), 0);
      doc.autoTable({
        startY: y, margin: { left: ml, right: mr }, theme: 'grid',
        head: [['Désignation', 'Commandé', 'Déjà livré', 'Livré ce jour', 'Reste']],
        body: items.map(it => [it.designation || '—', fmt(it.qty), fmt(it.prev), fmt(it.delivered), fmt(rest(it))]),
        foot: items.length > 1 ? [['TOTAL', fmt(sum(it => num(it.qty))), fmt(sum(it => num(it.prev))), fmt(sum(it => num(it.delivered))), fmt(sum(rest))]] : undefined,
        styles: { font: 'helvetica', fontSize: 9, cellPadding: 2.6, lineColor: LINE, lineWidth: 0.2, textColor: DARK },
        headStyles: { fillColor: modern ? ACC : (tpl === 'sobre' ? [235, 235, 235] : tint(0.9)), textColor: modern ? WHITE : (tpl === 'sobre' ? DARK : ACC), fontStyle: 'bold', halign: 'center' },
        footStyles: { fillColor: [241, 245, 249], textColor: DARK, fontStyle: 'bold', halign: 'center' },
        alternateRowStyles: { fillColor: tpl === 'sobre' ? [248, 248, 248] : tint(0.95) },
        columnStyles: { 0: { halign: 'left' }, 1: { halign: 'center', cellWidth: 24 }, 2: { halign: 'center', cellWidth: 24 }, 3: { halign: 'center', cellWidth: 28 }, 4: { halign: 'center', cellWidth: 22, fontStyle: 'bold' } },
        didParseCell: (hk) => { if (hk.section === 'foot' && hk.column.index === 0) hk.cell.styles.halign = 'left'; }
      });
      y = doc.lastAutoTable.finalY + 8;

      // --- Observations ---
      if ((d.notes || '').trim()) {
        if (y > 225) { doc.addPage(); y = 20; }
        sf('bold', 7); sc(ACC); doc.text('OBSERVATIONS', ml, y);
        sf('normal', 8.5); sc(DARK);
        const nl = doc.splitTextToSize(d.notes.trim(), cw); doc.text(nl, ml, y + 5);
        y += nl.length * 4.2 + 10;
      }

      // --- Mention + signatures ---
      if (y > 232) { doc.addPage(); y = 20; }
      sf('italic', 8); sc(GRAY);
      const mention = doc.splitTextToSize('Marchandises reçues en bon état et en quantités conformes, sauf réserves mentionnées ci-dessus.', cw);
      doc.text(mention, ml, y); y += mention.length * 4 + 4;
      const sw = (cw - 8) / 2, sh = 38;
      const sigBox = (x, title, lines, img) => {
        dc(LINE, 0.3); fc(WHITE); doc.roundedRect(x, y, sw, sh, 3, 3, 'FD');
        sf('bold', 7.5); sc(ACC); doc.text(title, x + 4, y + 6);
        sf('normal', 8.5); sc(GRAY); lines.forEach((l, i) => doc.text(l, x + 4, y + 12 + i * 5));
        if (img) { try { const ip = doc.getImageProperties(img), k = Math.min(34 / ip.width, 14 / ip.height); doc.addImage(img, img.startsWith('data:image/png') ? 'PNG' : 'JPEG', x + 4, y + 22, ip.width * k, ip.height * k, undefined, 'FAST'); } catch (_) {} }
        sf('normal', 7.5); sc(GRAY); doc.text('Signature', x + 4, y + sh - 3);
      };
      sigBox(ml, 'LE LIVREUR', ['Nom : ' + (d.carrier || d.signatoryName || ''), 'Date : ' + localDate(d.docDate)], state.sigImgDataURL);
      sigBox(ml + sw + 8, 'LE CLIENT — REÇU PAR', ['Nom : ', 'Date : '], null);

      // --- Pied de page + numéros de page ---
      const pages = doc.getNumberOfPages();
      const ids = [s.ifu ? 'IFU : ' + s.ifu : '', s.rccm ? 'RCCM : ' + s.rccm : ''].filter(Boolean).join('  ·  ');
      for (let i = 1; i <= pages; i++) {
        doc.setPage(i); sf('normal', 7.5); sc(GRAY);
        if (ids) doc.text(ids, ml, 288);
        doc.text(`Page ${i}/${pages}`, pw - mr, 288, { align: 'right' });
      }
      return await deliverPdf(doc, `BORDEREAU_${d.docNumber || 'sans-numero'}.pdf`, returnBlob);
    } catch (err) {
      console.error('Erreur PDF bordereau :', err);
      toast('Erreur lors de la génération du PDF', 'error');
      return null;
    }
  }

  async function isOverLimit() {
    if (!state.currentUser || state.isAdmin) return false;
    await loadDocCountFromSupabase();            // chiffres frais du serveur (et non ceux du cache du téléphone)
    if (state.docCount < state.docLimit) return false;
    const d = collectData();
    return !getHistory().some(it => it.docNumber === d.docNumber && it.mode === d.mode);
  }

  async function exportPDF(opts) {
    const returnBlob = !!(opts && opts.returnBlob === true);   // true = pour l'envoi WhatsApp (pas de téléchargement)
    if (await isOverLimit()) { showLimitModal(); return null; }
    if (state.mode === 'bordereau') return exportBordereauPDF(returnBlob);
    const body = $('#itemsBody');
    if (!body || body.rows.length === 0) { toast('Ajoutez au moins une ligne', 'error'); return; }

    try {
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
      const pw = 210, ml = 15, mr = 15, cw = pw - ml - mr;
      const curr = $('#currency')?.value || state.settings?.defaultCurrency || 'CFA';
      const mode = MODES[state.mode] || MODES.devis;
      const s = state.settings || {};
      const status = STATUS_LABELS[state.docStatus] || STATUS_LABELS.draft;

      const SF = (style, size) => { doc.setFont('helvetica', style); doc.setFontSize(size); };
      const SC = (r, g, b) => doc.setTextColor(r, g, b);
      const FC = (r, g, b) => doc.setFillColor(r, g, b);
      const DC = (r, g, b, lw) => { doc.setDrawColor(r, g, b); doc.setLineWidth(lw || 0.3); };

      const tpl = s.pdfTemplate || 'classic';
      const ACC = tpl === 'sobre' ? [45, 55, 72] : hexToRgb(s.accentColor);
      const tintOf = k => ACC.map(v => Math.round(v + (255 - v) * k));
      const BLUE = ACC;
      const BLUE_LT = ACC;
      const GRAY_DK = [30, 30, 40];
      const GRAY_MD = [100, 110, 130];
      const GRAY_LT = [160, 170, 190];
      const GRAY_BG = [245, 247, 250];
      const WHITE = [255, 255, 255];
      const BLACK = [20, 20, 30];

      let y = 12;
      if (tpl === 'modern') { FC(...ACC); doc.rect(0, 0, pw, 33, 'F'); }
      const HEAD_TXT = tpl === 'modern' ? WHITE : BLUE;
      const HEAD_SUB = tpl === 'modern' ? [225, 242, 236] : GRAY_MD;

      // === EN-TETE : Logo + coordonnees ===
      let logoW = 0;
      if (state.logoDataURL) {
        try {
          const imgFmt = state.logoDataURL.startsWith('data:image/png') ? 'PNG' : 'JPEG';
          const ip = doc.getImageProperties(state.logoDataURL);
          const k = Math.min(32 / ip.width, 20 / ip.height);      // logo plus grand, sans déformation
          const lw = ip.width * k, lh = ip.height * k;
          doc.addImage(state.logoDataURL, imgFmt, ml, y, lw, lh, undefined, 'FAST');
          logoW = lw + 6;
        } catch (_) {}
      }

      SF('bold', 13);
      SC(...HEAD_TXT);
      const cName = $('#emitterName')?.value || s.companyName || 'Votre entreprise';
      doc.text(cName, ml + logoW, y + 6);

      SF('normal', 7.5);
      SC(...HEAD_SUB);
      const cSubtitle = s.managerName ? `${s.managerName} ${s.managerFirstname || ''}`.trim() : '';
      if (cSubtitle) doc.text(cSubtitle, ml + logoW, y + 11);

      const rightX = pw - mr;
      const eTel = $('#emitterTel')?.value || s.phone, eMail = $('#emitterEmail')?.value || s.email;
      const coords = [
        eTel ? `Tél. ${eTel}` : '',
        eMail || '',
        s.website || '',
        [$('#emitterAddress')?.value || s.address, $('#emitterExtra')?.value || [s.city, s.country].filter(Boolean).join(', ')].filter(Boolean).join(', ')
      ].filter(Boolean);
      let cy = y;
      coords.forEach(line => {
        if (line) { doc.text(line, rightX, cy, { align: 'right' }); cy += 4; }
      });

      y = Math.max(y + 20, cy + 2) + (tpl === 'modern' ? 18 : 10);

      // === TITRE ===
      SF('bold', 26);
      SC(...GRAY_DK);
      doc.text(mode.label, ml, y);

      DC(...BLUE_LT, 1.2);
      doc.line(ml, y + 3, ml + 28, y + 3);

      // Date box a droite
      const dateBoxW = 52;
      const dateBoxX = rightX - dateBoxW;
      FC(...GRAY_BG);
      DC(...GRAY_LT, 0.3);
      doc.roundedRect(dateBoxX, y - 12, dateBoxW, 16, 3, 3, 'FD');
      SF('bold', 6.5);
      SC(...GRAY_MD);
      doc.text('DATE DE CRÉATION', dateBoxX + 5, y - 6);
      SF('bold', 8);
      SC(...BLUE);
      doc.text(localDate($('#docDate')?.value) || new Date().toLocaleDateString('fr-FR'), dateBoxX + 5, y - 1);
      if (mode.hasValidity && $('#docValidity')?.value) {
        const dl = daysUntil($('#docValidity').value);
        SF('normal', 6.5);
        SC(...GRAY_LT);
        doc.text(`Valide ${dl !== null ? dl + ' jours' : ''}`, dateBoxX + 5, y + 3.5);
      }

      y += 10;

      // Numero + badge statut
      SF('normal', 8.5);
      SC(...GRAY_MD);
      doc.text(`N° ${$('#docNumber')?.value || '—'}`, ml, y);

      const statColors = {
        draft:    [160, 170, 190],
        sent:     [59, 130, 246],
        accepted: [21, 128, 61],
        invoiced: [8, 145, 178],
        paid:     [4, 120, 87],
        refused:  [185, 28, 28],
        expired:  [245, 158, 11]
      };
      const stCol = statColors[state.docStatus] || statColors.draft;
      const statLabel = status.label.toUpperCase();
      const statW = doc.getTextWidth(statLabel) + 10;
      const statX = ml + 38;
      FC(...stCol);
      doc.roundedRect(statX, y - 4, statW, 8, 4, 4, 'F');
      SF('bold', 6.5);
      SC(...WHITE);
      doc.text(statLabel, statX + statW / 2, y + 1.5, { align: 'center' });

      y += 5;
      DC(...GRAY_LT, 0.3);
      doc.line(ml, y, rightX, y);
      y += 8;

      // === CLIENT ===
      SF('bold', 7);
      SC(...BLUE);
      doc.text('CLIENT', ml, y);
      y += 4;

      const cardH = 26;
      FC(...WHITE);
      DC(...GRAY_LT, 0.3);
      doc.roundedRect(ml, y, cw, cardH, 4, 4, 'FD');

      const c1 = ml + 6, c2 = ml + cw * 0.36, c3 = ml + cw * 0.68;
      const cliItems = [
        { l: 'SOCIÉTÉ',          v: $('#clientName')?.value || 'Client non renseigné', x: c1,  y: y + 6 },
        { l: 'IFU / RCCM',        v: $('#clientSiret')?.value || '',                   x: c2,  y: y + 6 },
        { l: 'EMAIL',            v: $('#clientEmail')?.value || '',                   x: c3,  y: y + 6 },
        { l: 'TÉLÉPHONE',        v: $('#clientTel')?.value || '',                     x: c1,  y: y + 16 },
        { l: 'ADRESSE',          v: [$('#clientAddress')?.value, $('#clientExtra')?.value].filter(Boolean).join(', ') || '', x: c2, y: y + 16 },
      ];
      cliItems.forEach(it => {
        if (!it.v) return;
        SF('normal', 6);
        SC(...GRAY_LT);
        doc.text(it.l, it.x, it.y);
        SF('bold', 7.5);
        SC(...GRAY_DK);
        doc.text(it.v, it.x, it.y + 3.5);
      });
      y += cardH + 10;

      // === PRESTATIONS ===
      SF('bold', 7);
      SC(...BLUE);
      doc.text('PRESTATIONS', ml, y);
      y += 4;

      const tableRows = [];
      for (const tr of body.rows) {
        const q = num(tr.querySelector('[data-field="qty"]')?.value);
        const p = num(tr.querySelector('[data-field="price"]')?.value);
        const des = tr.querySelector('[data-field="designation"]')?.value || '';
        const parts = des.split('\n');
        const main = parts[0] || '';
        const sub = parts[1] || '';
        tableRows.push([
          { content: main + (sub ? '\n' + sub : ''), styles: { fontStyle: sub ? 'normal' : 'bold', textColor: sub ? GRAY_MD : GRAY_DK } },
          { content: String(q), styles: { halign: 'center' } },
          { content: `${fmt(p)} ${curr}`, styles: { halign: 'right' } },
          { content: `${fmt(q * p)} ${curr}`, styles: { halign: 'right', fontStyle: 'bold' } }
        ]);
      }

      doc.autoTable({
        head: [[
          { content: 'DESCRIPTION', styles: { halign: 'left' } },
          { content: 'QTE', styles: { halign: 'center' } },
          { content: 'PRIX UNITAIRE', styles: { halign: 'right' } },
          { content: 'TOTAL HT', styles: { halign: 'right' } }
        ]],
        body: tableRows,
        startY: y,
        margin: { left: ml, right: mr },
        styles: {
          fontSize: 8.5,
          cellPadding: { top: 4, bottom: 4, left: 5, right: 5 },
          lineColor: [220, 225, 235],
          lineWidth: 0.2,
        },
        headStyles: {
          fillColor: tpl === 'modern' ? ACC : (tpl === 'sobre' ? [235, 235, 235] : tintOf(0.9)),
          textColor: tpl === 'modern' ? WHITE : (tpl === 'sobre' ? GRAY_DK : ACC),
          fontStyle: 'bold',
          fontSize: 7,
          cellPadding: { top: 4, bottom: 4, left: 5, right: 5 }
        },
        alternateRowStyles: { fillColor: tpl === 'sobre' ? [248, 248, 248] : tintOf(0.95) },
        columnStyles: {
          0: { cellWidth: 'auto' },
          1: { cellWidth: 16 },
          2: { cellWidth: 38 },
          3: { cellWidth: 38 }
        }
      });

      y = doc.lastAutoTable.finalY + 10;
      if (y > 245) { doc.addPage(); y = 20; }

      // === TOTAUX ===
      const subtotal = tableRows.reduce((s, _, i) => {
        const tr = body.rows[i];
        return s + num(tr.querySelector('[data-field="qty"]')?.value) * num(tr.querySelector('[data-field="price"]')?.value);
      }, 0);
      const discOn = $('#discountEnabled')?.checked || false;
      const discRate = discOn ? num($('#discountRate')?.value) : 0;
      const discount = subtotal * discRate / 100;
      const afterDisc = subtotal - discount;
      const vatOn = $('#vatEnabled')?.checked || false;
      const vatRate = vatOn ? num($('#vatRate')?.value) : 0;
      const tax = afterDisc * vatRate / 100;
      const total = afterDisc + tax;

      const totBoxW = 72;
      const totBoxX = rightX - totBoxW;

      // Bloc noir TOTAL TTC
      FC(...(tpl === 'modern' ? ACC : BLACK));
      doc.roundedRect(totBoxX, y, totBoxW, 30, 5, 5, 'F');
      SF('normal', 6.5);
      SC(...GRAY_LT);
      doc.text('TOTAL TTC', totBoxX + 8, y + 7);
      SF('bold', 15);
      SC(...WHITE);
      doc.text(`${fmt(total)} ${curr}`, totBoxX + 8, y + 20);

      // Details a gauche
      const dx = ml;
      const dy = y + 5;
      SF('normal', 8);
      SC(...GRAY_MD);
      doc.text('Total HT', dx, dy);
      SF('bold', 8);
      SC(...GRAY_DK);
      doc.text(`${fmt(subtotal)} ${curr}`, dx + 55, dy, { align: 'right' });

      let dyy = dy + 7;
      if (discOn) {
        SF('normal', 8); SC(...GRAY_MD);
        doc.text(`Remise (${discRate}%)`, dx, dyy);
        SF('bold', 8); SC(...GRAY_DK);
        doc.text(`-${fmt(discount)} ${curr}`, dx + 55, dyy, { align: 'right' });
        dyy += 7;
      }
      if (vatOn) {
        SF('normal', 8); SC(...GRAY_MD);
        doc.text(`TVA (${vatRate}%)`, dx, dyy);
        SF('bold', 8); SC(...GRAY_DK);
        doc.text(`${fmt(tax)} ${curr}`, dx + 55, dyy, { align: 'right' });
        dyy += 7;
      }
      SF('bold', 8); SC(...GRAY_DK);
      doc.text('Total TTC', dx, dyy);
      doc.text(`${fmt(total)} ${curr}`, dx + 55, dyy, { align: 'right' });
      if ($('#depositEnabled')?.checked) {
        const dRate = Math.min(100, num($('#depositRate')?.value)), dAmt = total * dRate / 100;
        dyy += 7; SF('normal', 8); SC(...GRAY_MD);
        doc.text(`Acompte (${dRate}%)`, dx, dyy);
        SF('bold', 8); SC(...GRAY_DK); doc.text(`${fmt(dAmt)} ${curr}`, dx + 55, dyy, { align: 'right' });
        dyy += 7; SF('normal', 8); SC(...GRAY_MD);
        doc.text('Reste à payer', dx, dyy);
        SF('bold', 8); SC(...GRAY_DK); doc.text(`${fmt(total - dAmt)} ${curr}`, dx + 55, dyy, { align: 'right' });
      }

      y = Math.max(y + 36, dyy + 8);   // les détails (remise, TVA, acompte) peuvent dépasser le bloc noir

      // === MONTANT EN LETTRES ===
      if (s.amountWords !== false && total > 0) {
        if (y > 245) { doc.addPage(); y = 20; }
        SF('italic', 8); SC(...GRAY_DK);
        const wl = doc.splitTextToSize(montantPhrase(total, curr, state.mode), cw);
        doc.text(wl, ml, y);
        y += wl.length * 4 + 6;
      }

      // === MODES DE PAIEMENT (+ QR code) ===
      const payTxt = (s.paymentDetails || '').trim();
      if (payTxt) {
        const payLines = payTxt.split('\n').map(l => l.trim()).filter(Boolean);
        const qrOn = !!s.showQR && typeof window.qrcode === 'function';
        const boxH = Math.max(payLines.length * 4.5 + 12, qrOn ? 34 : 0);
        if (y + boxH > 272) { doc.addPage(); y = 20; }
        FC(...GRAY_BG); DC(...GRAY_LT, 0.3);
        doc.roundedRect(ml, y, cw, boxH, 3, 3, 'FD');
        SF('bold', 7); SC(...BLUE); doc.text('MODES DE PAIEMENT', ml + 5, y + 6);
        SF('normal', 8.5); SC(...GRAY_DK);
        payLines.forEach((l, i) => doc.text(l, ml + 5, y + 12 + i * 4.5));
        if (qrOn) {
          try {
            const qr = window.qrcode(0, 'M'); qr.addData(payTxt); qr.make();
            const nMod = qr.getModuleCount(), size = 26, cell = size / nMod;
            const qx = pw - mr - size - 6, qy = y + (boxH - size) / 2;
            FC(255, 255, 255); doc.rect(qx - 1.5, qy - 1.5, size + 3, size + 3, 'F');
            FC(...BLACK);
            for (let rr = 0; rr < nMod; rr++) for (let cc = 0; cc < nMod; cc++) if (qr.isDark(rr, cc)) doc.rect(qx + cc * cell, qy + rr * cell, cell + 0.05, cell + 0.05, 'F');
          } catch (_) {}
        }
        y += boxH + 8;
      }

      // === CONDITIONS ===
      const notesTxt = $('#docNotes')?.value?.trim();
      if (notesTxt) {
        if (y > 225) { doc.addPage(); y = 20; }
        SF('bold', 7); SC(...BLUE); doc.text('CONDITIONS', ml, y);
        SF('normal', 8); SC(...GRAY_MD);
        const nl = doc.splitTextToSize(notesTxt, cw);
        doc.text(nl, ml, y + 5);
        y += nl.length * 4 + 10;
      }
      if (y > 235) { doc.addPage(); y = 20; }

      // === SIGNATURE ===
      SF('bold', 7);
      SC(...BLUE);
      doc.text('SIGNATURE', ml, y);
      y += 4;

      const signName = $('#signatoryName')?.value?.trim() || '';
      const signRole = $('#signatoryRole')?.value?.trim() || '';
      if (signName) {
        SF('bold', 9); SC(...GRAY_DK);
        doc.text(signName, ml, y + 5);
        if (signRole) {
          SF('normal', 8); SC(...GRAY_MD);
          doc.text(signRole, ml, y + 10);
        }
        y += 15;
      }
      if (state.sigImgDataURL) {
        try {
          doc.addImage(state.sigImgDataURL, state.sigImgDataURL.startsWith('data:image/png') ? 'PNG' : 'JPEG', ml, y, 40, 16, undefined, 'FAST');
          y += 18;
        } catch (_) {}
      }
      DC(...GRAY_LT, 0.5);
      doc.line(ml, y, ml + 55, y);
      y += 6;

      const place = $('#placeOfIssue')?.value;
      if (place) {
        SF('normal', 8); SC(...GRAY_MD);
        doc.text(`Fait à ${place}, le ${new Date().toLocaleDateString('fr-FR')}`, ml, y);
      }

      // === FOOTER ===
      const pageH = doc.internal.pageSize.height;
      const footY = pageH - 10;
      DC(...GRAY_LT, 0.3);
      doc.line(ml, footY - 2, rightX, footY - 2);
      SF('normal', 6.5);
      SC(...GRAY_MD);
      const footLines = [
        s.footer || `${s.companyName || ''} - ${[s.address, s.city, s.country].filter(Boolean).join(', ') || ''}`,
        s.ifu ? `IFU : ${s.ifu}` : '',
        s.rccm ? `RCCM : ${s.rccm}` : ''
      ].filter(Boolean);
      let fy = footY + 1;
      footLines.forEach(line => {
        doc.text(line, pw / 2, fy, { align: 'center' });
        fy += 3;
      });

      const filename = `${mode.label}_${$('#docNumber')?.value || 'sans-numero'}.pdf`;
      if (returnBlob) return { blob: doc.output('blob'), filename };
      if (isNative()) {
        try { await nativeShareFile(doc.output('blob'), filename); toast('PDF prêt ✓', 'success'); }
        catch (e) { if (!/cancel/i.test(String((e && e.message) || e))) toast('Impossible d\'ouvrir le PDF : ' + ((e && e.message) || e), 'error', 6000); }
        return;
      }
      doc.save(filename);
      toast('PDF généré ✓', 'success');

    } catch (err) {
      console.error('Erreur PDF :', err);
      toast('Erreur lors de la génération du PDF', 'error');
      return null;
    }
  }

  /* ============================================================
     DASHBOARD
     ============================================================ */
  function dashboardEmpty(message) {
    return `<div class="dashboard-empty"><i class="fas fa-sparkles"></i><span>${message}</span></div>`;
  }

  function renderDashboard() {
    const hist = getHistory();
    const today = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const greeting = $('#dashboardGreetingName');
    const s_gr = state.settings || {};
    const greetName = [s_gr.managerName, s_gr.managerFirstname].filter(Boolean).join(' ').trim()
      || state.currentUser?.email?.split('@')[0] || 'Utilisateur';
    if (greeting) greeting.textContent = greetName;
    const label = $('#dashboardTodayLabel');
    if (label) label.textContent = `Aujourd'hui, ${today}, gardez une lecture immédiate de votre activité.`;

    const devisDocs = hist.filter(d => d.mode === 'devis');
    const devis = devisDocs.length;
    const invoices = hist.filter(d => d.mode === 'facture');
    const factures = invoices.length;
    const curr = state.settings?.defaultCurrency || 'CFA';
    const depOf = d => d.depositEnabled ? computeTTC(d) * Math.min(100, num(d.depositRate)) / 100 : 0;
    const collected = invoices.reduce((t, d) => t + (d.docStatus === 'paid' ? computeTTC(d) : depOf(d)), 0);
    const invTotal = invoices.reduce((t, d) => t + computeTTC(d), 0);
    const won = devisDocs.filter(d => ['accepted', 'invoiced', 'paid'].includes(d.docStatus)).length;
    const setTxt = (id, v) => { const el = $('#' + id); if (el) el.textContent = v; };
    setTxt('kpiCollected', `${fmt(collected)} ${curr}`);
    setTxt('kpiRemaining', `${fmt(Math.max(0, invTotal - collected))} ${curr}`);
    setTxt('kpiRemainingSub', `Sur ${factures} facture${factures > 1 ? 's' : ''} émise${factures > 1 ? 's' : ''}`);
    setTxt('kpiQuotes', String(devis));
    setTxt('kpiQuotesSub', `${won} accepté${won > 1 ? 's' : ''} ou facturé${won > 1 ? 's' : ''}`);
    setTxt('kpiConversion', `${devis ? Math.round(won / devis * 100) : 0}%`);
    const blAll = hist.filter(d => d.mode === 'bordereau'), blPartial = blAll.filter(d => d.docStatus === 'partial').length;
    setTxt('kpiDeliveries', String(blAll.length));
    setTxt('kpiDeliveriesSub', `${blPartial} partielle${blPartial > 1 ? 's' : ''} · ${blAll.length - blPartial} complète${blAll.length - blPartial > 1 ? 's' : ''}`);
    const wel = $('#dashboardWelcome'); if (wel) wel.style.display = hist.length ? 'none' : '';

    // Graphique CA
    const monthMap = new Map();
    hist.forEach(doc => {
      const key = (doc.docDate || todayISO()).slice(0, 7);
      monthMap.set(key, (monthMap.get(key) || 0) + computeTTC(doc));
    });
    const revenueEntries = Array.from(monthMap.entries()).sort(([a], [b]) => a.localeCompare(b)).slice(-6);
    const maxRevenue = Math.max(1, ...revenueEntries.map(([, value]) => value));
    const revenueChart = $('#revenueChart');
    if (revenueChart) {
      revenueChart.innerHTML = revenueEntries.length
        ? revenueEntries.map(([month, value]) => `<div class="chart-bar-col"><span class="chart-bar-label">${month.slice(5)}</span><div class="chart-bar-track"><div class="chart-bar-fill" style="height:${Math.max(8, (value / maxRevenue) * 100)}%"></div></div><strong>${fmt(value)}</strong></div>`).join('')
        : dashboardEmpty('Aucun chiffre à représenter.');
    }

    // Donut
    const bordereaux = hist.filter(d => d.mode === 'bordereau').length;
    const totalDocs = Math.max(1, devis + factures + bordereaux);
    const donut = $('#docsDonut');
    const legend = $('#docsLegend');
    if (donut) donut.style.background = `conic-gradient(var(--primary) 0 ${(devis / totalDocs) * 360}deg, var(--secondary) ${(devis / totalDocs) * 360}deg ${((devis + factures) / totalDocs) * 360}deg, #f59e0b ${((devis + factures) / totalDocs) * 360}deg ${((devis + factures + bordereaux) / totalDocs) * 360}deg, rgba(15,23,42,.15) ${((devis + factures + bordereaux) / totalDocs) * 360}deg 360deg)`;
    if (legend) legend.innerHTML = [
      ['Devis', devis],
      ['Factures', factures],
      ['Bordereaux', bordereaux]
    ].map(([label, value]) => `<div class="legend-item"><span>${label}</span><strong>${value}</strong></div>`).join('');

    // Documents récents
    const recent = hist.slice(0, 5);
    const recentWrap = $('#dashboardRecentDocs');
    if (recentWrap) recentWrap.innerHTML = recent.length ? recent.map(doc => `<button class="dashboard-list-item" data-doc="${escHtml(doc.docNumber || '')}"><span><strong>${escHtml(doc.docNumber || 'Sans numéro')}</strong><small>${escHtml(doc.client?.name || 'Client non renseigné')}</small></span><strong>${fmt(computeTTC(doc))} ${doc.currency || curr}</strong></button>`).join('') : dashboardEmpty('Aucun document sauvegardé.');

    // Top clients
    const topClients = Object.values(hist.reduce((acc, doc) => {
      const name = doc.client?.name || 'Client non renseigné';
      acc[name] = acc[name] || { name, amount: 0, count: 0 };
      acc[name].amount += computeTTC(doc);
      acc[name].count += 1;
      return acc;
    }, {})).sort((a, b) => b.amount - a.amount).slice(0, 5);
    const topClientsWrap = $('#dashboardTopClients');
    if (topClientsWrap) topClientsWrap.innerHTML = topClients.length ? topClients.map(client => `<div class="dashboard-list-item static"><span><strong>${escHtml(client.name)}</strong><small>${client.count} document(s)</small></span><strong>${fmt(client.amount)} ${curr}</strong></div>`).join('') : dashboardEmpty('Ajoutez vos premiers clients.');

    // Documents en attente
    const pending = hist.filter(doc => ['draft', 'sent', 'expired'].includes(doc.docStatus)).slice(0, 5);
    const pendingWrap = $('#dashboardPendingDocs');
    if (pendingWrap) pendingWrap.innerHTML = pending.length ? pending.map(doc => `<div class="dashboard-list-item static"><span><strong>${escHtml(doc.docNumber || 'Sans numéro')}</strong><small>${STATUS_LABELS[doc.docStatus]?.label || 'Brouillon'} · ${escHtml(doc.client?.name || 'Client')}</small></span><strong>${fmt(computeTTC(doc))} ${doc.currency || curr}</strong></div>`).join('') : dashboardEmpty('Aucun document en attente.');
  }

  /* ============================================================
     ÉVÉNEMENTS PRINCIPAUX
     ============================================================ */
  function bindEvents() {
    // Status select
    $('#docStatus')?.addEventListener('change', (e) => {
      state.docStatus = e.target.value;
      e.target.dataset.val = e.target.value;
      scheduleSave();
    });

    // Undo / Redo buttons
    $('#btnUndo')?.addEventListener('click', undo);
    $('#btnRedo')?.addEventListener('click', redo);

    // Topbar actions
    $('#btnArchive')?.addEventListener('click', archiveDocument);
    $('#btnPdf')?.addEventListener('click', exportPDF);

    // Add row
    $('#addRow')?.addEventListener('click', () => addRow({}, true));

    // Remove row (delegation)
    $('#itemsBody')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-action="remove-row"]');
      if (!btn) return;
      const tr = btn.closest('tr');
      if (!tr) return;
      const body = $('#itemsBody');
      if (body.children.length > 1) { tr.remove(); }
      else {
        tr.querySelector('[data-field="designation"]').value = '';
        tr.querySelector('[data-field="qty"]').value   = '1';
        tr.querySelector('[data-field="price"]').value = '0';
      }
      recalculate(); scheduleSave(); snapshotState();
    });

    // Input changes on items
    $('#itemsBody')?.addEventListener('input', e => {
      const field = e.target.dataset?.field;
      if (field === 'qty' || field === 'price') {
        const v = parseFloat(e.target.value);
        if (v < 0 || !Number.isFinite(v)) e.target.value = 0;
      }
      recalculate(); scheduleSave();
    });

    // Checkboxes TVA / Remise
    $('#vatEnabled')?.addEventListener('change',      () => { recalculate(); scheduleSave(); });
    $('#discountEnabled')?.addEventListener('change', () => { recalculate(); scheduleSave(); });
    $('#vatRate')?.addEventListener('input',          () => { recalculate(); scheduleSave(); });
    $('#discountRate')?.addEventListener('input',     () => { recalculate(); scheduleSave(); });
    $('#depositEnabled')?.addEventListener('change',  () => { recalculate(); scheduleSave(); });
    $('#depositRate')?.addEventListener('input',      () => { recalculate(); scheduleSave(); });

    // All inputs → autosave
    const allInputs = [
      '#emitterName','#emitterAddress','#emitterExtra','#emitterTel','#emitterEmail',
      '#clientName','#clientAddress','#clientExtra','#clientSiret','#clientTel','#clientEmail',
      '#docNumber','#docDate','#docValidity','#placeOfIssue','#docNotes','#signatoryName'
    ];
    allInputs.forEach(id => $(id)?.addEventListener('input', scheduleSave));
    $('#signatoryRole')?.addEventListener('change', scheduleSave);

    // Logo
    $('#logoPlaceholder')?.addEventListener('click', () => $('#logoUpload')?.click());
    $('#logoUpload')?.addEventListener('change', e => {
      const file = e.target.files?.[0];
      if (!file) return;
      readImage(file).then(dataUrl => {
        const ev = { target: { result: dataUrl } };
        state.logoDataURL = ev.target.result;
        const lp = $('#logoPreview'), lph = $('#logoPlaceholder');
        if (lp)  { lp.src = ev.target.result; lp.style.display = 'block'; }
        if (lph) lph.style.display = 'none';
        scheduleSave();
      });
      e.target.value = '';
    });

    // Signature image
    const sigZone = $('#sigUploadZone');
    sigZone?.addEventListener('click', () => { if (!$('#sigImgPreview').src || $('#sigImgPreview').style.display === 'none') $('#sigImgUpload')?.click(); });
    $('#sigImgUpload')?.addEventListener('change', e => {
      const file = e.target.files?.[0];
      if (!file) return;
      readImage(file).then(dataUrl => {
        const ev = { target: { result: dataUrl } };
        state.sigImgDataURL = ev.target.result;
        const sp = $('#sigImgPreview'), sph = $('#sigUploadPlaceholder'), scb = $('#btnClearSig');
        if (sp) { sp.src = ev.target.result; sp.style.display = 'block'; }
        if (sph) sph.style.display = 'none';
        if (scb) scb.style.display = 'flex';
        scheduleSave();
      });
      e.target.value = '';
    });
    $('#btnClearSig')?.addEventListener('click', () => {
      state.sigImgDataURL = null;
      const sp = $('#sigImgPreview'), sph = $('#sigUploadPlaceholder'), scb = $('#btnClearSig');
      if (sp) { sp.src = ''; sp.style.display = 'none'; }
      if (sph) sph.style.display = 'flex';
      if (scb) scb.style.display = 'none';
      scheduleSave();
    });

    // Date courante
    const cd = $('#currentDate');
    if (cd) cd.textContent = new Date().toLocaleDateString('fr-FR');

    // History filters
    $('#historySearch')?.addEventListener('input', renderHistory);
    $('#filterType')?.addEventListener('change',   renderHistory);
    $('#filterStatus')?.addEventListener('change', renderHistory);

    // Clients
    $('#clientsSearch')?.addEventListener('input', renderClientsView);
    $('#btnSaveClient')?.addEventListener('click', saveCurrentClient);
    $('#btnPickClient')?.addEventListener('click', openClientPicker);
    $('#btnAddClientManual')?.addEventListener('click', () => {
      switchView('editor');
      ['#clientName','#clientAddress','#clientExtra','#clientSiret','#clientTel','#clientEmail']
        .forEach(id => { const el = $(id); if (el) el.value = ''; });
      $('#clientName')?.focus();
    });

    // Client picker modal
    $('#btnCloseClientPicker')?.addEventListener('click', () => $('#clientPickerModal')?.classList.remove('open'));
    $('#clientPickerModal')?.addEventListener('click', e => { if (e.target === $('#clientPickerModal')) $('#clientPickerModal').classList.remove('open'); });
    $('#clientPickerSearch')?.addEventListener('input', e => renderClientPickerList(e.target.value));

    // Reminder banner close
    $('#reminderClose')?.addEventListener('click', () => { const b = $('#reminderBanner'); if (b) b.style.display = 'none'; });

    // Client name smart autocomplete
    const clientNameInput = $('#clientName');
    const clientDropdown  = $('#clientDropdown');
    if (clientNameInput && clientDropdown) {
      clientNameInput.addEventListener('input', () => {
        const q = clientNameInput.value.toLowerCase();
        if (!q) { clientDropdown.classList.remove('open'); return; }
        const matches = getClients().filter(c => c.name.toLowerCase().includes(q)).slice(0, 5);
        if (matches.length === 0) { clientDropdown.classList.remove('open'); return; }
        clientDropdown.innerHTML = matches.map(c => `
          <div class="client-dropdown-item" data-id="${c.id}">
            <strong>${escHtml(c.name)}</strong>
            <span>${escHtml([c.tel, c.address].filter(Boolean).join(' · '))}</span>
          </div>`).join('');
        clientDropdown.classList.add('open');
        clientDropdown.querySelectorAll('.client-dropdown-item').forEach(item => {
          item.addEventListener('click', () => {
            const c = getClients().find(x => x.id === item.dataset.id);
            if (c) fillClientFields(c);
            clientDropdown.classList.remove('open');
          });
        });
      });
      document.addEventListener('click', e => {
        if (!e.target.closest('.client-suggest-wrap')) clientDropdown.classList.remove('open');
      });
    }

    // Article autocompletion — dropdown temps réel
    const articleDropdown = document.createElement('div');
    articleDropdown.className = 'article-dropdown';
    articleDropdown.id = 'articleDropdown';
    document.body.appendChild(articleDropdown);

    function showArticleDropdown(input, query) {
      if (!query || query.length < 2) { articleDropdown.classList.remove('open'); return; }
      const matches = getArticleSuggestions(query);
      if (matches.length === 0) { articleDropdown.classList.remove('open'); return; }
      const rect = input.getBoundingClientRect();
      articleDropdown.style.left = rect.left + 'px';
      articleDropdown.style.top = (rect.bottom + 4) + 'px';
      articleDropdown.style.width = rect.width + 'px';
      const curr = state.settings?.defaultCurrency || 'CFA';
      articleDropdown.innerHTML = matches.map(a => `
        <div class="article-dropdown-item" data-designation="${escHtml(a.designation)}" data-qty="${a.qty}" data-price="${a.price}">
          <strong>${escHtml(a.designation)}</strong>
          <span>${fmt(a.qty)} × ${fmt(a.price)} ${curr}</span>
        </div>`).join('');
      articleDropdown.classList.add('open');
      articleDropdown.querySelectorAll('.article-dropdown-item').forEach(item => {
        item.addEventListener('click', () => {
          const row = input.closest('tr');
          if (row) {
            input.value = item.dataset.designation;
            const qtyInput = row.querySelector('[data-field="qty"]');
            const priceInput = row.querySelector('[data-field="price"]');
            if (qtyInput) qtyInput.value = item.dataset.qty || 1;
            if (priceInput) priceInput.value = item.dataset.price || 0;
            recalculate(); scheduleSave();
          }
          articleDropdown.classList.remove('open');
        });
      });
    }

    $('#itemsBody')?.addEventListener('input', e => {
      if (e.target.dataset?.field === 'designation') {
        showArticleDropdown(e.target, e.target.value.trim());
      }
    });

    document.addEventListener('click', e => {
      if (!e.target.closest('#articleDropdown') && !e.target.closest('[data-field="designation"]')) {
        articleDropdown.classList.remove('open');
      }
    });

    // Article memory — sauvegarde quand on quitte le champ
    $('#itemsBody')?.addEventListener('focusout', function(e) {
      const input = e.target.closest('[data-field="designation"]');
      if (!input) return;
      const designation = input.value.trim();
      if (!designation) return;
      const row = input.closest('tr');
      if (!row) return;
      const qty = num(row.querySelector('[data-field="qty"]')?.value, 0);
      const price = num(row.querySelector('[data-field="price"]')?.value, 0);
      addArticle(designation, qty, price);
      articleDropdown.classList.remove('open');
    }, true);

    // Currency change
    $('#currency')?.addEventListener('change', () => { recalculate(); scheduleSave(); });

    // Dashboard actions
    $('#dashboardCreateDoc')?.addEventListener('click', () => switchView('editor'));

    // Click events: recent docs
    document.addEventListener('click', e => {
      const recentDoc = e.target.closest('[data-doc]');
      if (recentDoc) {
        const doc = getHistory().find(row => row.docNumber === recentDoc.dataset.doc);
        if (doc) { applyData(doc); switchView('editor'); }
      }
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); archiveDocument(); }
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); undo(); }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.shiftKey && e.key === 'z'))) { e.preventDefault(); redo(); }
      if (e.key === 'Escape') {
        $('#clientPickerModal')?.classList.remove('open');
      }
    });
  }

  /* ============================================================
     SUPABASE — SYNC
     ============================================================ */
  async function syncDocumentToSupabase(data, isNew) {
    if (!navigator.onLine) return 'error';
    try {
      const payload = { 
        user_id: state.currentUser.id, 
        mode: data.mode, 
        doc_number: data.docNumber, 
        doc_date: data.docDate || null, 
        status: data.docStatus || 'draft', 
        client_name: data.client?.name || '', 
        total_ttc: computeTTC(data), 
        data 
      };
      if (isNew) {
        const { error } = await supabase.from('documents').insert(payload);
        if (!error) { state.docCount++; updateCounterBadge(); return 'ok'; }
        if (/doc_limit_reached/.test(error.message || '')) return 'limit';
        if (/account_not_active/.test(error.message || '')) return 'inactive';
        return 'error';
      } else {
        const { error } = await supabase.from('documents').update({ ...payload, updated_at: new Date().toISOString() })
          .eq('user_id', state.currentUser.id)
          .eq('doc_number', data.docNumber)
          .eq('mode', data.mode);
        return error ? 'error' : 'ok';
      }
    } catch (e) { console.error('Sync Supabase:', e); return 'error'; }
  }

  async function loadDocCountFromSupabase() {
    if (!navigator.onLine) return;
    if (!state.currentUser) return;
    try {
      const { count } = await supabase.from('documents')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', state.currentUser.id);
      state.docCount = count || 0;
    } catch (e) { console.error('Count:', e); }
    try {
      const { data: us } = await supabase.from('user_settings').select('doc_limit').eq('user_id', state.currentUser.id).maybeSingle();
      if (us && us.doc_limit && !state.isAdmin) state.docLimit = us.doc_limit;
    } catch (e) { /* limite par défaut */ }
    updateCounterBadge();
  }

  async function loadHistoryFromSupabase() {
    if (!state.currentUser) return;
    try {
      const { data: rows, error } = await supabase.from('documents')
        .select('data, created_at, updated_at')
        .eq('user_id', state.currentUser.id)
        .order('created_at', { ascending: false })
        .limit(100);
      if (error || !rows?.length) return;
      const remoteHist = rows.map(r => ({ ...r.data, savedAt: r.updated_at || r.created_at }));
      // Les documents créés hors ligne (pas encore envoyés) ne doivent jamais être écrasés
      const pend = getQueue();
      const keep = getHistory().filter(d => pend[docKey(d)] || d.localOnly);
      const keepKeys = new Set(keep.map(docKey));
      saveHistory([...keep, ...remoteHist.filter(d => !keepKeys.has(docKey(d)))].slice(0, 100));
      updateHistoryBadge();
    } catch (e) { console.error('History load:', e); }
  }

  async function deleteDocFromSupabase(docNumber, mode) {
    if (!state.currentUser) return;
    try {
      await supabase.from('documents').delete()
        .eq('user_id', state.currentUser.id)
        .eq('doc_number', docNumber)
        .eq('mode', mode);
      state.docCount = Math.max(0, state.docCount - 1);
      updateCounterBadge();
    } catch (e) { console.error('Delete:', e); }
  }

  function updateCounterBadge() {
    const pct = Math.min(100, (state.docCount / state.docLimit) * 100);
    const bar  = $('#sdcBar');
    const lbl  = $('#sdcLabel');
    if (bar) { 
      bar.style.width = `${pct}%`; 
      bar.style.background = pct >= 100 ? 'var(--danger)' : pct >= 70 ? 'var(--warning)' : 'var(--success)'; 
    }
    if (lbl) lbl.textContent = `${state.docCount} / ${state.docLimit} documents`;
  }

  /* ============================================================
     AUTHENTIFICATION
     ============================================================ */
  function bindAuthEvents() {
    $('#tabLogin')?.addEventListener('click', () => {
      $('#tabLogin').classList.add('active');
      $('#tabRegister').classList.remove('active');
      $('#formLogin').style.display    = '';
      $('#formRegister').style.display = 'none';
      $('#formForgot').style.display   = 'none';
      clearAuthError('loginError');
    });

    $('#tabRegister')?.addEventListener('click', () => {
      $('#tabRegister').classList.add('active');
      $('#tabLogin').classList.remove('active');
      $('#formRegister').style.display = '';
      $('#formLogin').style.display    = 'none';
      $('#formForgot').style.display   = 'none';
      clearAuthError('registerError');
    });

    // Mot de passe oublié
    $('#btnForgot')?.addEventListener('click', () => {
      $('#formLogin').style.display = 'none'; $('#formForgot').style.display = '';
      const le = $('#loginEmail')?.value; if (le && $('#forgotEmail')) $('#forgotEmail').value = le;
      resetForgot();
    });
    $('#btnForgotBack')?.addEventListener('click', () => { resetForgot(); $('#formForgot').style.display = 'none'; $('#formLogin').style.display = ''; });
    $('#formForgot')?.addEventListener('submit', async (e) => { e.preventDefault(); forgotSubmit(); });
    $('#btnForgotResend')?.addEventListener('click', () => forgotRequest(true));
    // Nouveau mot de passe (lien reçu par e-mail)
    $('#formRecovery')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const p1 = $('#recPw1')?.value || '', p2 = $('#recPw2')?.value || '';
      if (p1.length < 8) { showAuthError('recError', 'Le mot de passe doit faire 8 caractères minimum.'); return; }
      if (p1 !== p2) { showAuthError('recError', 'Les deux mots de passe ne sont pas identiques.'); return; }
      setAuthLoading('btnRecSave', true);
      try {
        const { error } = await supabase.auth.updateUser({ password: p1 });
        if (error) throw error;
        state.recovering = false;
        history.replaceState(null, '', location.pathname);
        $('#recoveryOverlay').style.display = 'none';
        toast('Mot de passe modifié ✓ Vous êtes connecté.', 'success', 5000);
        const { data } = await supabase.auth.getSession(); onAuthStateChange(data?.session ?? null);
      } catch (err) { showAuthError('recError', /same|different/i.test(err?.message || '') ? "Choisissez un mot de passe différent de l'ancien." : 'Impossible de modifier le mot de passe : ' + (err?.message || 'erreur')); }
      finally { setAuthLoading('btnRecSave', false); }
    });
    $('#btnChangePw')?.addEventListener('click', changePassword);

    $$('.toggle-pw').forEach(btn => {
      btn.addEventListener('click', () => {
        const inp = $('#' + btn.dataset.target);
        if (!inp) return;
        const isHidden = inp.type === 'password';
        inp.type = isHidden ? 'text' : 'password';
        btn.querySelector('i').className = isHidden ? 'fas fa-eye-slash' : 'fas fa-eye';
      });
    });

    $('#formLogin')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearAuthError('loginError');
      const email    = $('#loginEmail')?.value?.trim();
      const password = $('#loginPassword')?.value;
      if (!email || !password) { showAuthError('loginError', 'Veuillez remplir tous les champs.'); return; }
      setAuthLoading('btnLogin', true);
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      setAuthLoading('btnLogin', false);
      if (error) {
        const msgs = { 
          'Invalid login credentials': 'Email ou mot de passe incorrect.', 
          'Email not confirmed': 'Veuillez confirmer votre email.', 
          'Too many requests': 'Trop de tentatives. Réessayez plus tard.' 
        };
        showAuthError('loginError', msgs[error.message] || error.message);
      }
    });

    $('#formRegister')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearAuthError('registerError');
      const email   = $('#regEmail')?.value?.trim();
      const pass    = $('#regPassword')?.value;
      const confirm = $('#regConfirm')?.value;
      if (!email || !pass || !confirm) { showAuthError('registerError', 'Veuillez remplir tous les champs.'); return; }
      if (pass.length < 8) { showAuthError('registerError', 'Le mot de passe doit contenir au moins 8 caractères.'); return; }
      if (pass !== confirm) { showAuthError('registerError', 'Les mots de passe ne correspondent pas.'); return; }
      setAuthLoading('btnRegister', true);
      const { data: signData, error } = await supabase.auth.signUp({ email, password: pass });
      setAuthLoading('btnRegister', false);
      if (error) { showAuthError('registerError', error.message); return; }
      if (signData?.session) { /* onAuthStateChange handles it */ }
      else {
        $('#tabLogin')?.click();
        const n = $('#authNotice');
        if (n) { n.innerHTML = '✅ <strong>Compte créé.</strong><br>⚠️ <strong>Étape obligatoire :</strong> confirmez votre email, puis connectez-vous.<br>🔒 Votre accès ne sera activé qu\'après <strong>validation par l\'administrateur</strong>. Tant que ce n\'est pas fait, vous ne pourrez pas utiliser l\'application.'; n.style.display = 'block'; }
      }
    });

    ['#btnLogout'].forEach(sel => $(sel)?.addEventListener('click', async () => {
      if (!confirm('Se déconnecter ?')) return;
      await doLogout();
    }));

    $('#btnLimitClose')?.addEventListener('click', () => { $('#limitOverlay').style.display = 'none'; });
    $('#btnRedeem')?.addEventListener('click', () => redeemCode('#redeemInput'));
    $('#btnRedeemSettings')?.addEventListener('click', () => redeemCode('#redeemInputSettings'));
    $('#btnGenCode')?.addEventListener('click', generateCode);
    // Réseau : indicateur + synchronisation au retour de la connexion
    window.addEventListener('offline', () => { updateNetBadge(); toast('Hors ligne — vous pouvez continuer à travailler, tout sera synchronisé ensuite.', 'info', 5000); });
    window.addEventListener('online', async () => {
      updateNetBadge();
      if (!state.currentUser) return;
      toast('Connexion rétablie — synchronisation…', 'info', 3000);
      const a = await fetchAccess(); if (a && isBlocked(a)) { showGate(a); return; }
      await flushSyncQueue(); await loadDocCountFromSupabase(); await loadHistoryFromSupabase();
      renderDashboard(); updateNetBadge();
    });
    updateNetBadge();
    // Thème clair / sombre
    let theme = 'light'; try { theme = window.localStorage.getItem('pg_theme') || 'light'; } catch (_) {}
    applyTheme(theme);
    $('#themeSwitch')?.addEventListener('change', e => {
      const next = e.target.checked ? 'dark' : 'light';
      applyTheme(next); try { window.localStorage.setItem('pg_theme', next); } catch (_) {}
    });
    $('#btnLogoutSettings')?.addEventListener('click', async () => { if (confirm('Se déconnecter ?')) await doLogout(); });
    $('#btnMakeBL2')?.addEventListener('click', () => createDeliveryFrom(collectData()));
    // Éditeur mobile : onglets Formulaire / Aperçu + barre d'actions
    $('#editorTabs')?.addEventListener('click', e => {
      const b = e.target.closest('button[data-tab]'); if (!b) return;
      $$('#editorTabs button').forEach(x => x.classList.toggle('on', x === b));
      const g = $('.editor-grid'); if (g) g.dataset.tab = b.dataset.tab;
      window.scrollTo?.(0, 0); $('.page-scroll')?.scrollTo?.(0, 0);
    });
    $('#mabSave')?.addEventListener('click', () => $('#btnArchive')?.click());
    $('#mabPdf')?.addEventListener('click', () => $('#btnPdf')?.click());
    $('#btnWhatsApp')?.addEventListener('click', sendWhatsApp);
    $('#btnMakeBL')?.addEventListener('click', () => createDeliveryFrom(collectData()));
    $('#btnInstall')?.addEventListener('click', async () => {
      if (!_deferredInstall) return;
      _deferredInstall.prompt();
      try { await _deferredInstall.userChoice; } catch (_) {}
      _deferredInstall = null; const b = $('#installBanner'); if (b) b.style.display = 'none';
    });
    $('#btnInstallLater')?.addEventListener('click', () => { try { window.localStorage.setItem('pg_install_dismissed', '1'); } catch (_) {} const b = $('#installBanner'); if (b) b.style.display = 'none'; });
    $('#mabWa')?.addEventListener('click', sendWhatsApp);
    // Accueil du tableau de bord (aucun document)
    $('#dashboardWelcome')?.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.goto) switchView(b.dataset.goto);
      else if (b.dataset.mode) $('.mode-nav-btn[data-mode="' + b.dataset.mode + '"]')?.click();
    });
    $('#btnCreateUser')?.addEventListener('click', createUserAccount);
    $('#btnTestMail')?.addEventListener('click', sendTestMail);
    $('#usersList')?.addEventListener('click', e => { const b = e.target.closest('button[data-act]'); if (b) userAction(b); });
    $('#btnGateRefresh')?.addEventListener('click', () => refreshAccess(false));
    $('#btnGateLogout')?.addEventListener('click', async () => { await doLogout(); });
    $('#btnGateRedeem')?.addEventListener('click', () => redeemCode('#gateCode'));
    $('#gateCode')?.addEventListener('keydown', e => { if (e.key === 'Enter') redeemCode('#gateCode'); });
    ['#redeemInput', '#redeemInputSettings'].forEach(id => $(id)?.addEventListener('keydown', e => { if (e.key === 'Enter') redeemCode(id); }));
  }

  function setAuthLoading(btnId, loading) {
    const btn = $('#' + btnId); if (!btn) return;
    btn.disabled = loading;
    const txt = btn.querySelector('.btn-text'), ico = btn.querySelector('.btn-loader');
    if (txt) txt.style.display = loading ? 'none' : '';
    if (ico) ico.style.display = loading ? '' : 'none';
  }

  function showAuthError(elId, msg) {
    const el = $('#' + elId); if (!el) return;
    el.textContent = msg; el.classList.add('visible');
    setTimeout(() => el.classList.remove('visible'), 5000);
  }

  function clearAuthError(elId) {
    const el = $('#' + elId); if (el) { el.textContent = ''; el.classList.remove('visible'); }
  }

  async function redeemCode(inputId) {
    const el = $(inputId), code = (el?.value || '').trim();
    if (!code) { toast('Saisissez un code', 'error'); return; }
    try {
      const { data, error } = await supabase.rpc('redeem_code', { p_code: code });
      if (error) throw error;
      state.docLimit = data; updateCounterBadge();
      if (el) el.value = '';
      $('#limitOverlay').style.display = 'none';
      if ($('#accessGate')?.style.display === 'flex') { hideGate(); showApp(); }
      toast(`Code activé : limite portée à ${fmt(data)} documents ✓`, 'success', 4500);
    } catch (e) {
      toast(/invalid_code/.test(e?.message || '') ? 'Code invalide ou déjà utilisé' : 'Activation impossible, réessayez', 'error', 4000);
    }
  }

  async function checkAdmin() {
    try {
      const { data } = await supabase.rpc('is_admin');
      const card = $('#adminCodesCard');
      if (card) card.style.display = data === true ? '' : 'none';
      const uc = $('#adminUsersCard'); if (uc) uc.style.display = data === true ? '' : 'none';
      if (data === true) {
        state.isAdmin = true; state.docLimit = 100000; updateCounterBadge(); loadCodes();
        const pend = await loadUsers();
        if (pend) toast(`${pend} compte${pend > 1 ? 's' : ''} en attente de validation (Mon entreprise › Administration)`, 'warning', 5000);
      }
    } catch (_) { /* pas admin */ }
  }

  async function loadCodes() {
    const box = $('#codesList'); if (!box) return;
    try {
      const { data, error } = await supabase.rpc('list_access_codes');
      if (error) throw error;
      box.innerHTML = (data || []).map(c => `<div class="code-item"><code>${escHtml(c.code)}</code><span>${fmt(c.doc_limit)} docs${c.note ? ' · ' + escHtml(c.note) : ''}</span><em class="${c.used_at ? 'used' : 'free'}">${c.used_at ? 'Utilisé par ' + escHtml(c.used_by_email || '—') : 'Disponible'}</em></div>`).join('') || '<p class="code-hint">Aucun code généré.</p>';
    } catch (e) { box.innerHTML = '<p class="code-hint">Liste indisponible.</p>'; }
  }

  async function generateCode() {
    const limit = parseInt($('#genLimit')?.value, 10) || 100000;
    const note = ($('#genNote')?.value || '').trim() || null;
    try {
      const { data, error } = await supabase.rpc('generate_access_code', { p_limit: limit, p_note: note });
      if (error) throw error;
      $('#genResult').innerHTML = `Code : <code>${escHtml(data)}</code> (${fmt(limit)} documents)`;
      try { await navigator.clipboard.writeText(data); toast('Code copié ✓', 'success'); } catch (_) { toast('Code généré ✓', 'success'); }
      if ($('#genNote')) $('#genNote').value = '';
      loadCodes();
    } catch (e) { toast('Génération impossible (compte admin requis)', 'error', 4000); }
  }

  function showLimitModal() {
    const c = $('#limitCount'); if (c) c.textContent = `${state.docLimit} documents`;
    $('#limitOverlay').style.display = 'flex';
  }

  /* ============================================================
     AUTH STATE
     ============================================================ */
  /* ============================================================
     ACCÈS : validation des comptes et administration des utilisateurs
     ============================================================ */
  let _gatePoll = null, _appPoll = null;

  // ----- Mode hors ligne : dernier accès vérifié mémorisé 14 jours, file de synchronisation des documents -----
  const ACCESS_CACHE_KEY = 'pg_access_cache', QUEUE_KEY = 'pg_sync_queue.v1', OFFLINE_MAX_DAYS = 14;
  const readAccessCache = () => {
    try {
      const c = JSON.parse(window.localStorage.getItem(ACCESS_CACHE_KEY) || 'null');
      return c && c.user && c.access && (Date.now() - c.at) < OFFLINE_MAX_DAYS * 864e5 ? c : null;
    } catch (_) { return null; }
  };
  const docKey = d => `${d.mode}|${d.docNumber}`;
  const getQueue = () => { try { return JSON.parse(window.localStorage.getItem(QUEUE_KEY)) || {}; } catch (_) { return {}; } };
  const setQueue = q => safeSet(QUEUE_KEY, JSON.stringify(q));
  const pendingNew = () => Object.values(getQueue()).filter(x => x && x.isNew).length;

  function updateNetBadge() {
    const b = $('#netBadge'); if (!b) return;
    const n = Object.keys(getQueue()).length;
    if (!navigator.onLine) { b.textContent = n ? `Hors ligne · ${n} à synchroniser` : 'Hors ligne'; b.className = 'net-badge off'; b.style.display = ''; }
    else if (n) { b.textContent = `${n} à synchroniser`; b.className = 'net-badge sync'; b.style.display = ''; }
    else b.style.display = 'none';
  }

  function queueDoc(data, isNew) {
    const q = getQueue(), k = docKey(data);
    q[k] = { isNew: !!(isNew || (q[k] && q[k].isNew)), at: Date.now() };
    setQueue(q); updateNetBadge();
  }

  async function upsertDocument(data) {
    try {
      const uid = state.currentUser.id;
      const payload = { user_id: uid, mode: data.mode, doc_number: data.docNumber, doc_date: data.docDate || null, status: data.docStatus || 'draft', client_name: data.client?.name || '', total_ttc: computeTTC(data), data };
      const { data: rows, error: e1 } = await supabase.from('documents').select('id').eq('user_id', uid).eq('doc_number', data.docNumber).eq('mode', data.mode).limit(1);
      if (e1) return 'error';
      if (rows && rows[0]) {
        const { error } = await supabase.from('documents').update({ ...payload, updated_at: new Date().toISOString() }).eq('id', rows[0].id);
        return error ? 'error' : 'ok';
      }
      const { error } = await supabase.from('documents').insert(payload);
      if (!error) { state.docCount++; updateCounterBadge(); return 'ok'; }
      if (/doc_limit_reached/.test(error.message || '')) return 'limit';
      if (/account_not_active/.test(error.message || '')) return 'inactive';
      return 'error';
    } catch (_) { return 'error'; }
  }

  let _flushing = false;
  async function flushSyncQueue() {
    if (_flushing || !state.currentUser || !navigator.onLine) return;
    const q = getQueue(), keys = Object.keys(q);
    if (!keys.length) return;
    _flushing = true; let done = 0, limited = false;
    try {
      for (const k of keys) {
        const doc = getHistory().find(d => docKey(d) === k);
        if (!doc) { delete q[k]; continue; }
        const res = await upsertDocument(doc);
        if (res === 'error') break;                       // réseau instable : on réessaiera plus tard
        delete q[k];
        if (res === 'limit') { limited = true; const hist = getHistory(); hist.forEach(d => { if (docKey(d) === k) d.localOnly = true; }); saveHistory(hist); }
        else if (res === 'inactive') { refreshAccess(); }
        else done++;
      }
    } finally { setQueue(q); _flushing = false; updateNetBadge(); }
    if (done) toast(`${done} document${done > 1 ? 's' : ''} synchronisé${done > 1 ? 's' : ''} ✓`, 'success', 4000);
    if (limited) showLimitModal();
  }

  async function doLogout() {
    state.loggedOutOnPurpose = true;
    try { window.localStorage.removeItem(ACCESS_CACHE_KEY); } catch (_) {}
    await supabase.auth.signOut();
  }

  function offlineStart() {
    const c = readAccessCache();
    if (!c || state.loggedOutOnPurpose) {
      showAuthModal();
      showAuthError('loginError', 'Connexion requise : connectez-vous une première fois avec du réseau.');
      return;
    }
    state.currentUser = c.user;
    const a = $('#authOverlay'); if (a) a.style.display = 'none';
    showApp();
    toast('Mode hors ligne — vos documents sont enregistrés sur cet appareil.', 'info', 5000);
  }

  async function fetchAccess() {
    try {
      const { data, error } = await supabase.rpc('my_access');
      if (error || !data) throw error || new Error('no data');
      state.access = data;
      if (state.currentUser) safeSet(ACCESS_CACHE_KEY, JSON.stringify({ user: { id: state.currentUser.id, email: state.currentUser.email }, access: data, at: Date.now() }));
      return data;
    } catch (_) {
      const c = readAccessCache();      // réseau absent : dernier accès vérifié (14 jours maximum)
      if (c && state.currentUser && c.user.id === state.currentUser.id) { state.access = { ...c.access, offline: true }; return state.access; }
      return null;
    }
  }
  const isBlocked = a => !a || a.banned || (a.status !== 'active' && !a.admin);

  function hideGate() {
    clearInterval(_gatePoll); _gatePoll = null;
    const g = $('#accessGate'); if (g) g.style.display = 'none';
  }

  function showGate(acc) {
    const g = $('#accessGate'); if (!g) return;
    const st = !acc ? 'error' : (acc.banned ? 'banned' : acc.status);
    const T = {
      pending:  ['Compte en attente de validation', "Votre compte n'est pas encore validé. Vous ne pouvez pas utiliser ProGestion tant que l'administrateur ne l'a pas activé. Contactez-le pour accélérer la validation : cette page se met à jour toute seule dès que c'est fait."],
      rejected: ['Accès bloqué', "L'administrateur a bloqué l'accès à ce compte. Contactez-le pour le débloquer."],
      banned:   ['Compte suspendu', "Votre compte est suspendu. Contactez l'administrateur."],
      error:    ['Vérification impossible', 'Impossible de vérifier votre accès. Vérifiez votre connexion puis cliquez sur « Vérifier mon statut ».']
    }[st] || ['Accès non activé', "Contactez l'administrateur."];
    $('#gateTitle').textContent = T[0]; $('#gateMsg').textContent = T[1];
    $('#gateStatus').textContent = '';
    g.style.display = 'flex';
    clearInterval(_gatePoll); _gatePoll = setInterval(() => refreshAccess(true), 20000);
  }

  async function refreshAccess(silent = false) {
    const acc = await fetchAccess();
    if (acc && !isBlocked(acc)) { hideGate(); showApp(); return; }
    if (!silent) $('#gateStatus').textContent = acc ? "Toujours pas validé. L'administrateur doit activer votre compte." : 'Vérification impossible, réessayez.';
  }

  function badge(u) {
    if (u.is_admin) return '<span class="u-badge adm">Admin</span>';
    return { pending: '<span class="u-badge pen">En attente</span>', active: '<span class="u-badge act">Actif</span>', rejected: '<span class="u-badge rej">Bloqué</span>' }[u.access_status] || '';
  }

  async function loadUsers() {
    const box = $('#usersList'); if (!box) return 0;
    try {
      const { data, error } = await supabase.rpc('admin_list_users');
      if (error) throw error;
      const list = data || [], pend = list.filter(u => u.access_status === 'pending').length;
      const pb = $('#pendingBadge'); if (pb) { pb.textContent = `${pend} en attente`; pb.style.display = pend ? '' : 'none'; }
      const btn = (act, label, u, cls = '') => `<button type="button" class="${cls}" data-act="${act}" data-id="${u.user_id}" data-email="${escHtml(u.email)}">${label}</button>`;
      box.innerHTML = list.map(u => `<div class="user-row"><div class="user-main"><strong>${escHtml(u.email)}</strong> ${badge(u)}<small>${u.docs_count} / ${u.doc_limit} documents · inscrit le ${new Date(u.created_at).toLocaleDateString('fr-FR')}</small></div><div class="user-actions">${u.is_admin ? '' : [
        u.access_status === 'pending' ? btn('approve', 'Valider', u) : '',
        u.access_status === 'rejected' ? btn('approve', 'Débloquer', u) : '',
        u.access_status === 'active' ? btn('docs', '+ Documents', u) : '',
        u.access_status === 'pending' ? btn('reject', 'Refuser', u) : '',
        u.access_status === 'active' ? btn('reject', 'Bloquer', u) : '',
        btn('pw', 'Mot de passe', u),
        btn('delete', 'Retirer', u, 'danger')].join('')}</div></div>`).join('') || '<p class="code-hint">Aucun utilisateur.</p>';
      return pend;
    } catch (e) { box.innerHTML = '<p class="code-hint">Liste indisponible.</p>'; return 0; }
  }

  async function userAction(btn) {
    const id = btn.dataset.id, act = btn.dataset.act;
    try {
      let r;
      if (act === 'approve') {
        r = await supabase.rpc('admin_update_user', { p_user: id, p_status: 'active', p_add_docs: 0 });
        if (!r?.error) {
          // Email « votre compte est activé » (non bloquant : la validation reste enregistrée même si l'envoi échoue)
          let mailOk = false, why = '';
          try {
            const { data, error } = await supabase.functions.invoke('notify-approved', { body: { user_id: id } });
            mailOk = !error && data?.ok === true;
            if (!mailOk) { why = data?.error || ''; if (error && !why) { try { why = (await error.context?.json?.())?.error || ''; } catch (_) {} } }
          } catch (_) {}
          toast(mailOk ? `Compte validé, email envoyé à ${btn.dataset.email} ✓` : (why === 'not_configured' ? "Compte validé. Email non envoyé : configurez GMAIL_USER et GMAIL_APP_PASSWORD dans Supabase." : "Compte validé, mais l'email n'a pas pu être envoyé."), mailOk ? 'success' : 'warning', 6000);
          loadUsers(); return;
        }
      } else if (act === 'docs') {
        const n = parseInt(prompt('Documents à ajouter (négatif pour en retirer) ?', '10'), 10);
        if (!Number.isFinite(n)) return;
        r = await supabase.rpc('admin_update_user', { p_user: id, p_status: null, p_add_docs: n });
      } else if (act === 'reject') {
        if (!confirm(`Bloquer l'accès de ${btn.dataset.email} ?`)) return;
        r = await supabase.rpc('admin_update_user', { p_user: id, p_status: 'rejected', p_add_docs: 0 });
      } else if (act === 'pw') {
        const pw = prompt(`Nouveau mot de passe pour ${btn.dataset.email} (8 caractères minimum).\nVous pouvez garder celui proposé :`, genPassword());
        if (pw === null) return;
        if (pw.length < 8) { toast('8 caractères minimum', 'error'); return; }
        const { data, error } = await supabase.functions.invoke('admin-set-password', { body: { user_id: id, password: pw } });
        let msg = data?.error; if (error && !msg) { try { msg = (await error.context?.json?.())?.error; } catch (_) {} }
        if (error || !data?.ok) throw new Error(msg || error?.message || 'Échec');
        try { await navigator.clipboard.writeText(pw); } catch (_) {}
        toast(`Mot de passe défini pour ${btn.dataset.email} (copié). Transmettez-le-lui.`, 'success', 8000); return;
      } else if (act === 'delete') {
        if (!confirm(`Retirer définitivement ${btn.dataset.email} et tous ses documents ?`)) return;
        r = await supabase.rpc('admin_delete_user', { p_user: id });
      }
      if (r?.error) throw r.error;
      toast('Modification enregistrée ✓', 'success'); loadUsers();
    } catch (e) { toast('Action impossible : ' + (e.message || 'erreur'), 'error', 4000); }
  }

  async function createUserAccount() {
    const email = ($('#newUserEmail')?.value || '').trim(), password = $('#newUserPass')?.value || '';
    const docs = parseInt($('#newUserDocs')?.value, 10);
    if (!email || password.length < 8) { toast('Email et mot de passe (8 caractères min.) requis', 'error'); return; }
    try {
      const { data, error } = await supabase.functions.invoke('create-user', { body: { email, password, docs: Number.isFinite(docs) ? docs : 10 } });
      let msg = data?.error;
      if (error && !msg) { try { msg = (await error.context?.json?.())?.error; } catch (_) {} }
      if (error || !data?.ok) throw new Error(msg || error?.message || 'Échec');
      // E-mail « compte activé » à l'utilisateur
      let mailMsg = '';
      try {
        const r = await supabase.functions.invoke('notify-approved', { body: { user_id: data.id } });
        let em = r.data?.error; if (r.error && !em) { try { em = (await r.error.context?.json?.())?.error; } catch (_) {} }
        mailMsg = (!r.error && r.data?.ok) ? ' · e-mail envoyé' : ' · e-mail NON envoyé (' + mailErrText(em || 'network') + ')';
      } catch (_) { mailMsg = ' · e-mail non envoyé'; }
      toast(`Compte créé pour ${email} ✓${mailMsg}`, mailMsg.includes('NON') || mailMsg.includes('non') ? 'warning' : 'success', 9000);
      ['#newUserEmail', '#newUserPass'].forEach(i => { const el = $(i); if (el) el.value = ''; });
      loadUsers();
    } catch (e) { toast('Création impossible : ' + e.message, 'error', 5000); }
  }

  /* ----- Réinitialisation du mot de passe par code (e-mail) ----- */
  let _fgStep = 1, _fgEmail = '', _fgTimer = null;
  const FG_ERR = {
    invalid_code: 'Code incorrect ou expiré. Vérifiez le code ou demandez-en un nouveau.',
    too_many_attempts: 'Trop d\'essais. Cliquez sur « Renvoyer le code ».',
    weak_password: 'Le mot de passe doit faire 8 caractères minimum.',
    same_password: 'Choisissez un mot de passe différent de l\'ancien.',
    invalid_email: 'Adresse e-mail invalide.',
    smtp_auth_failed: 'L\'envoi d\'e-mails n\'est pas encore configuré (Gmail refuse l\'identifiant). Prévenez l\'administrateur.',
    mail_failed: 'L\'e-mail n\'a pas pu être envoyé. Réessayez dans un instant.',
    not_configured: 'L\'envoi d\'e-mails n\'est pas encore configuré. Contactez l\'administrateur.'
  };
  const mailErrText = c => ({
    not_configured: 'Secrets manquants : ajoutez GMAIL_USER et GMAIL_APP_PASSWORD (Supabase › Edge Functions › Secrets).',
    smtp_auth_failed: 'Gmail refuse l\'identifiant : vérifiez GMAIL_USER (adresse complète) et GMAIL_APP_PASSWORD (mot de passe d\'application, 16 caractères).',
    mail_failed: 'L\'envoi a échoué, réessayez.'
  }[c] || ('erreur : ' + c));

  async function callReset(body) {
    const { data, error } = await supabase.functions.invoke('password-reset', { body });
    let msg = data?.error;
    if (error && !msg) { try { msg = (await error.context?.json?.())?.error; } catch (_) {} }
    if (error || !data?.ok) throw new Error(msg || 'network');
    return data;
  }

  function resetForgot() {
    _fgStep = 1; _fgEmail = ''; clearInterval(_fgTimer);
    const st = $('#forgotStep2'); if (st) st.style.display = 'none';
    const em = $('#forgotEmail'); if (em) em.readOnly = false;
    const ok = $('#forgotOk'); if (ok) ok.style.display = 'none';
    const t = $('#forgotBtnText'); if (t) t.textContent = 'Envoyer le code';
    const hp = $('#forgotHelp'); if (hp) hp.textContent = 'Saisissez votre adresse e-mail : nous vous envoyons un code à 6 chiffres pour choisir un nouveau mot de passe.';
    ['#forgotCode', '#forgotPw1', '#forgotPw2'].forEach(i => { const el = $(i); if (el) el.value = ''; });
    clearAuthError('forgotError');
  }

  function startResendCooldown() {
    const b = $('#btnForgotResend'); if (!b) return;
    let left = 60; b.disabled = true; clearInterval(_fgTimer);
    _fgTimer = setInterval(() => {
      left--; b.textContent = left > 0 ? `Renvoyer le code (${left} s)` : 'Renvoyer le code';
      if (left <= 0) { clearInterval(_fgTimer); b.disabled = false; }
    }, 1000);
    b.textContent = 'Renvoyer le code (60 s)';
  }

  async function forgotRequest(isResend = false) {
    const email = (isResend ? _fgEmail : ($('#forgotEmail')?.value || '')).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showAuthError('forgotError', FG_ERR.invalid_email); return; }
    setAuthLoading('btnForgotSend', true);
    try {
      await callReset({ action: 'request', email });
      _fgEmail = email; _fgStep = 2;
      $('#forgotEmail').value = email; $('#forgotEmail').readOnly = true;
      $('#forgotStep2').style.display = '';
      $('#forgotBtnText').textContent = 'Changer le mot de passe';
      $('#forgotHelp').textContent = 'Entrez le code à 6 chiffres reçu par e-mail (pensez aux courriers indésirables), puis choisissez votre nouveau mot de passe.';
      const ok = $('#forgotOk'); ok.textContent = `Si un compte existe pour ${email}, un code vient d'être envoyé. Il est valable 15 minutes.`; ok.style.display = 'block';
      startResendCooldown(); $('#forgotCode')?.focus();
    } catch (err) { showAuthError('forgotError', FG_ERR[err.message] || 'Impossible pour le moment, vérifiez votre connexion et réessayez.'); }
    finally { setAuthLoading('btnForgotSend', false); }
  }

  async function forgotSubmit() {
    if (_fgStep === 1) return forgotRequest(false);
    const code = ($('#forgotCode')?.value || '').trim(), p1 = $('#forgotPw1')?.value || '', p2 = $('#forgotPw2')?.value || '';
    if (!/^\d{6}$/.test(code)) { showAuthError('forgotError', 'Saisissez le code à 6 chiffres reçu par e-mail.'); return; }
    if (p1.length < 8) { showAuthError('forgotError', FG_ERR.weak_password); return; }
    if (p1 !== p2) { showAuthError('forgotError', 'Les deux mots de passe ne sont pas identiques.'); return; }
    setAuthLoading('btnForgotSend', true);
    try {
      await callReset({ action: 'confirm', email: _fgEmail, code, password: p1 });
      const email = _fgEmail; resetForgot();
      $('#formForgot').style.display = 'none'; $('#formLogin').style.display = '';
      if ($('#loginEmail')) $('#loginEmail').value = email; if ($('#loginPassword')) $('#loginPassword').value = '';
      const n = $('#authNotice'); if (n) { n.textContent = '✅ Mot de passe modifié. Connectez-vous avec votre nouveau mot de passe.'; n.style.display = 'block'; }
      toast('Mot de passe modifié ✓', 'success', 5000);
    } catch (err) { showAuthError('forgotError', FG_ERR[err.message] || 'Impossible pour le moment, réessayez.'); }
    finally { setAuthLoading('btnForgotSend', false); }
  }

  async function sendTestMail() {
    const btn = $('#btnTestMail'); if (btn) btn.disabled = true;
    try {
      const { data, error } = await supabase.functions.invoke('notify-approved', { body: { test: true } });
      let msg = data?.error; if (error && !msg) { try { msg = (await error.context?.json?.())?.error; } catch (_) {} }
      if (error || !data?.ok) throw new Error(msg || 'network');
      toast(`E-mail de test envoyé à ${data.to} ✓ Vérifiez votre boîte (et les indésirables).`, 'success', 7000);
    } catch (e) { toast('Test échoué — ' + mailErrText(e.message), 'error', 9000); }
    finally { if (btn) btn.disabled = false; }
  }

  function genPassword() {
    const A = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
    const r = new Uint32Array(10); (window.crypto || {}).getRandomValues ? window.crypto.getRandomValues(r) : r.forEach((_, i) => { r[i] = Math.floor(Math.random() * 4294967295); });
    return Array.from(r, v => A[v % A.length]).join('');
  }

  function showRecovery() {
    const a = $('#authOverlay'); if (a) a.style.display = 'none';
    const o = $('#recoveryOverlay'); if (o) o.style.display = 'flex';
  }

  async function changePassword() {
    const cur = $('#pwCurrent')?.value || '', p1 = $('#pwNew')?.value || '', p2 = $('#pwNew2')?.value || '', msg = $('#pwMsg');
    const say = (t, ok) => { if (msg) { msg.textContent = t; msg.style.color = ok ? '#047857' : '#b91c1c'; } };
    if (!cur) return say('Saisissez votre mot de passe actuel.');
    if (p1.length < 8) return say('Le nouveau mot de passe doit faire 8 caractères minimum.');
    if (p1 !== p2) return say('Les deux nouveaux mots de passe ne sont pas identiques.');
    if (p1 === cur) return say("Le nouveau mot de passe doit être différent de l'ancien.");
    const btn = $('#btnChangePw'); if (btn) btn.disabled = true;
    try {
      state.pwCheck = true;   // la vérification ne doit pas relancer toute l'application
      const { error: e1 } = await supabase.auth.signInWithPassword({ email: state.currentUser.email, password: cur });
      if (e1) { say('Mot de passe actuel incorrect.'); return; }
      const { error: e2 } = await supabase.auth.updateUser({ password: p1 });
      if (e2) { say(/same|different/i.test(e2.message) ? "Choisissez un mot de passe différent de l'ancien." : 'Changement impossible : ' + e2.message); return; }
      ['#pwCurrent', '#pwNew', '#pwNew2'].forEach(i => { const el = $(i); if (el) el.value = ''; });
      say('Mot de passe modifié ✓', true); toast('Mot de passe modifié ✓', 'success');
    } catch (e) { say('Changement impossible, réessayez.'); }
    finally { state.pwCheck = false; if (btn) btn.disabled = false; }
  }

  function onAuthStateChange(session) {
    if (session?.user) state.loggedOutOnPurpose = false;
    if (state.pwCheck) return;                                   // vérification du mot de passe actuel en cours
    if (state.recovering && session?.user) { state.currentUser = session.user; showRecovery(); return; }
    if (session?.user) {
      state.currentUser = session.user;
      showApp();
    } else {
      if (!navigator.onLine && !state.loggedOutOnPurpose && readAccessCache()) return;   // pas de déconnexion forcée hors ligne
      state.currentUser = null;
      state.docCount = 0;
      hideGate(); clearInterval(_appPoll);
      showAuthModal();
    }
  }

  function showAuthModal() {
    const o = $('#authOverlay'); if (o) o.style.display = 'flex';
    const su = $('#sidebarUser'), bl = $('#btnLogout'), sdc = $('#sidebarDocCounter');
    if (su) su.style.display = 'none';
    if (bl) bl.style.display = 'none';
    if (sdc) sdc.style.display = 'none';
  }

  async function showApp() {
    const acc = await fetchAccess();
    if (isBlocked(acc)) {
      const a = $('#authOverlay'); if (a) a.style.display = 'none';
      showGate(acc); return;
    }
    hideGate();
    const ae = $('#accountEmail'); if (ae) ae.textContent = state.currentUser?.email || '—';
    state.isAdmin = !!acc.admin;
    state.docLimit = acc.admin ? 100000 : (acc.doc_limit || DOC_LIMIT);
    clearInterval(_appPoll);   // un blocage décidé par l'admin prend effet en moins d'une minute
    _appPoll = setInterval(async () => { const a = await fetchAccess(); if (a && isBlocked(a)) showGate(a); }, 60000);
    const o = $('#authOverlay'); if (o) o.style.display = 'none';

    const su = $('#sidebarUser'); if (su) su.style.display = 'flex';
    const bl = $('#btnLogout');   if (bl) bl.style.display = 'flex';
    const sdc = $('#sidebarDocCounter'); if (sdc) sdc.style.display = 'block';
    const email = state.currentUser?.email || '';
    const sueEl = $('#sidebarUserEmail'); if (sueEl) sueEl.textContent = email;
    const suaEl = $('#sidebarUserAvatar'); if (suaEl) suaEl.textContent = email.charAt(0).toUpperCase();

    loadDocCountFromSupabase();
    checkAdmin();
    flushSyncQueue().then(() => loadHistoryFromSupabase()).then(() => { renderDashboard(); populateClientDatalist(); updateNetBadge(); });

    await pullUserData();
    state.settings = loadSettings();
    await compactStorage();

    applySettingsToEditor();
    loadDraft();
    recalculate();
    ensureOneRow();
    populateClientDatalist();
    populateItemDatalist();
    updateHistoryBadge();
    checkExpiringDocs();
    snapshotState();
    renderDashboard();
    populateSettingsPanel();
    updateWorkspaceHeader(state.currentView);
  }

  /* ============================================================
     INITIALISATION
     ============================================================ */
  async function init() {
    // Charger les paramètres
    state.settings = loadSettings();
    
    const authOverlay = $('#authOverlay');
    if (authOverlay) authOverlay.style.display = 'flex';

    const dn = $('#docNumber');
    if (dn && !dn.value) dn.placeholder = peekNextNumber('devis');

    const docDate = $('#docDate');
    if (docDate && !docDate.value) docDate.value = todayISO();

    const cd = $('#currentDate');
    if (cd) cd.textContent = new Date().toLocaleDateString('fr-FR');

    bindSidebarEvents();
    bindEvents();
    bindAuthEvents();
    bindSettingsEvents();

    try {
      if (/type=recovery/.test(location.hash)) state.recovering = true;
      supabase.auth.onAuthStateChange((event, session) => { if (event === 'PASSWORD_RECOVERY') state.recovering = true; onAuthStateChange(session); });
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      onAuthStateChange(data?.session ?? null);
      if (!data?.session && !navigator.onLine) offlineStart();
      if (/error_code=otp_expired|error=access_denied/.test(location.hash)) {
        history.replaceState(null, '', location.pathname);
        showAuthError('loginError', 'Ce lien a expiré ou a déjà été utilisé. Cliquez sur « Mot de passe oublié ? » pour en recevoir un nouveau.');
      }
    } catch (err) {
      console.error('Auth init:', err);
      offlineStart();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();