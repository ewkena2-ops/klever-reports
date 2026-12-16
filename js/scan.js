/* Klever — the quick office check-in page (scan.html).

   THE ASK (26 Oct 2026, the user): "when they scan, the site has to load
   faster". The door QR opened the whole site — 1.6 MB of scripts, the
   database and the person's home page — before the scan was even sent. This
   page loads the sign-in alone (Firebase's app and auth, already in the
   phone's cache from the site) and asks where the phone is at once; the scan
   goes to the same server as before (the WhatsApp agent's /attend →
   apps-script/Attend.js), with the same answers, read the same way as on the
   home page (js/app.js atScanCard — change both together).

   Sent to the whole page instead (index.html?scan=office&full=1): someone
   not signed in on this browser (an iPhone keeps the home-screen app's
   sign-in apart from Safari's), and the Chairman, whose scan can save the
   office's place.                                                         */
(function () {
  'use strict';

  var SDK = 'https://www.gstatic.com/firebasejs/12.19.0/';
  var ATTEND_URL = 'https://whatsapp-agent-production-bcc8.up.railway.app/attend';
  var IOS = /iPhone|iPad|iPod/.test(navigator.userAgent || '');

  var lang = 'en';
  try { lang = localStorage.getItem('klever.lang') === 'am' ? 'am' : 'en'; } catch (e) {}
  var urlLang = new URLSearchParams(location.search).get('lang');
  if (urlLang === 'am' || urlLang === 'en') {
    lang = urlLang;
    try { localStorage.setItem('klever.lang', urlLang); } catch (e) {}
  }
  document.documentElement.lang = lang;
  function t(k) { var v = T[lang] && T[lang][k]; return v != null ? v : (T.en[k] != null ? T.en[k] : k); }
  function tf(k, o) { return t(k).replace(/\{(\w+)\}/g, function (m, n) { return o[n] != null ? o[n] : m; }); }
  /* "7:45"; in Amharic "ጠዋቱ 1፡45 / 7:45 AM" (js/app.js atStartWord) */
  function startWord(hm) {
    var s = String(hm || '8:00'), m = /^(\d{1,2}):(\d{2})/.exec(s);
    if (lang !== 'am' || !m) return s;
    return 'ጠዋቱ ' + ((Number(m[1]) + 6) % 12 || 12) + '፡' + m[2] + ' / ' + s + ' AM';
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  var box = document.getElementById('scanbox');
  var links = document.getElementById('scanlinks');
  document.getElementById('scantitle').textContent = t('scanTitle');
  document.title = t('scanTitle') + ' · Klever';

  /* the whole site, scanning (sign-in, the Chairman's place), or just home */
  function fullUrl() {
    var q = new URLSearchParams(location.search);
    q.set('scan', 'office'); q.set('full', '1');
    return 'index.html?' + q.toString();
  }
  function homeUrl() {
    var q = new URLSearchParams(location.search);
    q.delete('scan'); q.delete('full');
    return 'index.html' + (q.toString() ? '?' + q.toString() : '');
  }

  function show(kind, text, sub) {
    box.innerHTML = '';
    box.className = 'ins atscan ' + kind;
    box.appendChild(el('div', 'atbig', text));
    if (sub) box.appendChild(el('div', 'atsub', sub));
  }
  function button(label, act) {
    var b = el('button', 'mfpick atagain', label);
    b.type = 'button';
    b.onclick = function () { b.disabled = true; act(b); };
    box.appendChild(b);
    return b;
  }
  /* "Open my page", under every answer */
  function homeLink(label, href) {
    links.innerHTML = '';
    var a = el('a', 'pushbtn', label);
    a.href = href;
    links.appendChild(a);
  }
  function metres(m) {
    m = Math.max(0, Math.round(Number(m) || 0));
    if (m < 1000) return m + (lang === 'am' ? ' ሜትር' : ' m');
    return (m / 1000).toFixed(1) + (lang === 'am' ? ' ኪ.ሜ' : ' km');
  }
  function dur(m) {
    m = Math.max(0, Math.round(m || 0));
    var h = Math.floor(m / 60), r = m % 60;
    if (lang === 'am') return (h ? h + ' ሰዓት' + (r ? ' ' : '') : '') + (r || !h ? r + ' ደቂቃ' : '');
    return (h ? h + ' h' + (r ? ' ' : '') : '') + (r || !h ? r + ' min' : '');
  }

  /* the scan began when this page was asked for, not when its answer comes
     (11 Nov 2026, js/where.js kleverScanClock): the loading, the wait for
     the place and a "Try again" no longer make anyone late */
  var clock = window.kleverScanClock || null;
  if (clock) clock.begin(clock.pageStart());

  /* the location asked for on the first screen (9 Nov 2026, the user: "ask
     location turned on the first try") */
  show('wait', t('atLocAsk'), t('atLocAskSub'));
  /* no fix yet after 10 seconds: say it is still looking (js/where.js) */
  var waiting = true;
  function still(s) {
    var sub = waiting && s >= 10 && box.querySelector('.atsub');
    if (sub) sub.textContent = t('atLocStill');
  }
  /* asked at once, while the sign-in loads: off the WiFi it is ready when the answer comes */
  var early = window.kleverWhere ? window.kleverWhere(still) : Promise.resolve({ err: 'none' });

  /* the person signed in on this browser, or null */
  var userP = Promise.all([import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js')]).then(function (m) {
    var A = m[0], U = m[1];
    var app = A.getApps().length ? A.getApps()[0] : A.initializeApp(FIREBASE_CONFIG);
    var auth = U.getAuth(app);
    return new Promise(function (res) {
      var off = U.onAuthStateChanged(auth, function (u) {
        try { if (off) off(); } catch (e) {}
        res(u || null);
      });
    });
  });

  function failed() {
    show('bad', t('atFailed'));
    button(t('atTryAgain'), function () { location.reload(); });
    homeLink(t('scanOpen'), homeUrl());
  }

  userP.then(function (user) {
    /* Not signed in here. Most often the door QR opened a browser that keeps
       nothing from one day to the next (an iPhone's Code Scanner, Private
       browsing): Yonas typed his password at the door five mornings running
       (10 Nov 2026). The app, where they are signed in, has "Check in now"
       (js/app.js atGo) — say that first; signing in here stays below. */
    if (!user) {
      show('bad', t('scanNotYou'), t('scanUseApp'));
      box.appendChild(el('div', 'atsub', t('scanOrHere')));
      homeLink(t('scanSignInBtn'), fullUrl());
      return;
    }
    if (/^chairman@/i.test(user.email || '')) { location.replace(fullUrl()); return; }
    if (clock) clock.who(String(user.email || '').toLowerCase().split('@')[0]);

    /* plain text, so the phone sends it straight away: JSON would first ask
       the server "may I?" — one more trip on a slow line */
    var tokP = user.getIdToken();        /* fetched now, while the place is found: an old one is renewed over the line */
    function send(loc) {
      return tokP.then(function (tok) {
        var body = { idToken: tok };
        if (loc) body.loc = loc;
        /* how long ago the scan began: the office counts from then */
        if (clock) body.ago = Math.round(clock.ago());
        return fetch(ATTEND_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body: JSON.stringify(body) });
      }).then(function (r) {
        return r.json()['catch'](function () { return { ok: false, why: 'unavailable' }; });
      });
    }
    var placeErr = '';
    function place() {
      waiting = true;
      show('wait', t('atLocAsk'), t('atLocAskSub'));
      window.kleverWhere(still).then(function (loc) {
        waiting = false;
        if (loc.err) return locHelp(loc.err);
        show('wait', t('atChecking'));
        return send(loc).then(answer);
      }).then(null, failed);
    }
    /* the same arrival when it began in the last 10 minutes, else a new one */
    function again() { if (clock) clock.begin(Date.now()); place(); }
    function locHelp(err) {
      show('bad', t(err === 'denied' ? 'atLocDenied' : 'atLocSlow'));
      var ua = navigator.userAgent || '';
      /* opened inside a QR app's own browser (Android "wv"), which gives no location: Chrome can */
      if (/Android/.test(ua) && /; wv\)|FBAN|FBAV|Instagram|Telegram/.test(ua)) {
        box.appendChild(el('div', 'atsub', t('atHelpApp')));
        var go = el('a', 'pushbtn atagain', t('atOpenChrome'));
        go.href = 'intent://' + location.host + location.pathname + '?scan=office#Intent;scheme=https;package=com.android.chrome;end';
        box.appendChild(go);
      }
      box.appendChild(el('div', 'atsub', t('atHelpHead')));
      var ol = el('ol', 'atsteps');
      (IOS ? ['atHelpI1', 'atHelpI2', 'atHelpI3', 'atHelpBack'] : ['atHelpA1', 'atHelpA2', 'atHelpA3', 'atHelpBack'])
        .forEach(function (k) { ol.appendChild(el('li', '', t(k))); });
      box.appendChild(ol);
      button(t('atTryAgain'), again);
      homeLink(t('scanOpen'), homeUrl());
    }
    function answer(a) {
      var w = a.why || 'unavailable';
      /* the arrival is over once in; shown to be somewhere else, the next try counts from its own time */
      if (clock && a.ok) clock.clear();
      if (clock && !a.ok && w === 'far') clock.away(a.dist, a.acc);
      /* sent without the place because the phone gave none, and the WiFi did not do instead: how to allow it */
      if (!a.ok && (w === 'not-wifi' || w === 'no-wifi-set') && placeErr) return locHelp(placeErr);
      if (a.chairman) { location.replace(fullUrl()); return; }
      homeLink(t('scanOpen'), homeUrl());
      var saved = a.queued ? t('atSaved') : '';
      var how = a.place ? tf('atByPlace', { m: metres(a.dist) }) : '';
      if (a.ok && a.already) return show(a.late ? 'late' : 'good', tf('atAlready', { at: a.at }), saved);
      if (a.ok) {
        /* the 7:45 rule (16 Dec 2026): the day's start, and what late costs — said by the server */
        var fine = a.told ? t('atToldNoFine') : a.half ? t('atFineHalf') : a.fine ? tf('atFineBirr', { b: a.fine }) : '';
        /* answered by the check-in server, which cannot see a reason written before 7:45 */
        if (fine && a.fineIf && !a.told) fine += ' ' + t('atFineUnless');
        return a.late ? show('late', tf('atLate', { at: a.at, m: dur(a.minsLate), start: startWord(a.start) }),
                             (how ? how + ' ' : '') + (fine ? fine + ' ' : '') + (saved || (a.told ? '' : t('scanLateWhy'))))
                      : show('good', tf('atOnTime', { at: a.at }), (how ? how + ' ' : '') + saved);
      }
      if (w === 'holiday') return show('bad', tf('atHoliday', { name: lang === 'am' && a.nameAm ? a.nameAm : (a.name || '') }));
      if (w === 'far') { show('bad', tf('atFar', { m: metres(a.dist) }), t('atFarSub')); button(t('atTryAgain'), again); return; }
      if (w === 'loc-poor') { show('bad', tf('atLocPoor', { m: metres(a.acc) }), t(IOS ? 'atLocPoorSubI' : 'atLocPoorSub')); button(t('atTryAgain'), again); return; }
      if (w === 'no-spot') return show('bad', t('atNoSpot'));
      var msg = { 'not-wifi': 'atNotWifi', 'no-wifi-set': 'atNoWifiSet', sunday: 'atSunday', 'not-office': 'atNotOffice',
                  signin: 'atSignIn' }[w] || 'atFailed';
      show('bad', t(msg), a.ip ? tf('atAddr', { ip: a.ip }) : '');
      if (msg === 'atFailed') button(t('atTryAgain'), function () { location.reload(); });
    }
    /* ONE send, WITH the place (9 Nov 2026). It used to go after 2.5 seconds
       without one when the phone was slower, for the office WiFi to decide —
       but the line's address changes most days, so nearly every scan is
       decided by place, and that first send was refused ("no place") before
       the place followed. Now the scan waits for the place; only when the
       phone gives none (blocked, or not found in time) is it sent without,
       for the WiFi — and if the WiFi does not do, how to allow location. */
    early.then(function (loc) {
      waiting = false;
      show('wait', t('atChecking'));
      if (loc.err) { placeErr = loc.err; return send(null).then(answer); }
      return send(loc).then(answer);
    }).then(null, failed);
  }, failed);
})();
