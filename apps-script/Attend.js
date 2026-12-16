/* Klever — office check-in: a QR code at the door, Klever's WiFi only.

   THE ASK (the user, 14 Oct 2026): "we build a QR code; when they scan it
   they are marked as attended, but they have to use Klever's WiFi". His
   answers that day: office staff only (the factory stays on Amaha's lists)
   · everyone has a smartphone · on arriving only · the scan is the record ·
   late after 8:00 AM (the factory letters' hours) · when someone does not
   scan, or scans late, their page asks why; the Chairman sees it all; no
   money is taken — their letters set no fine for it · one place, the office
   · a fixed internet line.
   FROM THU 17 DEC 2026 — THE 7:45 RULE (the owner, 16 Dec): the day starts
   at 7:45, late from 7:51, and late costs money (atRule_ below; the fines
   are charged by Rules.js the next morning; js/forms.js ATTEND_START).

   HOW. The QR opens the site (index.html?scan=office). Office staff are
   signed in on their phones already, so the site knows who it is. A web
   page cannot read the WiFi's name, and this script cannot see the address
   a request comes from, so the phone posts to the WhatsApp agent on
   Railway, which can: it adds the address it saw, and its shared secret,
   and passes the scan here. Everyone on Klever's WiFi reaches the internet
   from the one address the line has; a phone on mobile data, or at home,
   comes from another and is refused. An IPv6 address is matched on its
   first four groups (the line's own block), not the phone's own part.

   THE ADDRESS is kept in /attendwifi/office, which the Chairman sets on his
   page: a scan from an unknown address is not lost — it is kept in
   /attendfail, and his page shows, address by address, who tried; one tap
   says "this is Klever's WiFi". So the first morning sets it up by itself,
   and a new line or a changed address is fixed the same way.

   /attend/{yyyy-mm-dd}_{person}: the scan (time, late, minutes) written
   here; why (no scan, or late) written by the person from their page
   (firestore.rules). Read by the person, the Chairman and the ledger.     */

var AT_LATE_AFTER_ = 8 * 60;                 /* 8:00 AM — the factory gate (Gate.js); the office: atRule_ */
var AT_FROM_ = '2026-10-19';                   /* the first day counted (js/forms.js ATTEND_FROM) */

/* THE 7:45 RULE (the owner, 16 Dec 2026; js/forms.js ATTEND_START has the
   whole of it): from Thu 17 Dec the office day starts at 7:45, late from
   7:51 (5 minutes' grace), and late costs money — Rules.js charges it the
   next morning. Minutes late are counted from the start (7:45). A copy for
   when the schedule does not say (it always should). */
var AT_START_ = [
  { from: '2026-10-19', start: 480, grace: 0 },
  { from: '2026-12-17', start: 465, grace: 5, fines: [[470, 50], [495, 100], [525, 200]], halfAfter: 555 }
];
function atRule_(schedule, day) {
  var list = (schedule && schedule.attendStart && schedule.attendStart.length) ? schedule.attendStart : AT_START_;
  var r = list[0];
  list.forEach(function (x) { if (x.from <= day) r = x; });
  return { from: r.from, start: r.start, grace: r.grace || 0, lateAfter: r.start + (r.grace || 0),
           fines: r.fines || null, halfAfter: r.halfAfter == null ? null : r.halfAfter };
}
/* what a check-in at `mins` costs that day: null, { birr } or { half: true } */
function atFine_(schedule, day, mins) {
  var r = atRule_(schedule, day);
  if (!r.fines || !(mins > r.lateAfter)) return null;
  if (r.halfAfter != null && mins > r.halfAfter) return { half: true };
  var birr = 0;
  r.fines.forEach(function (f) { if (mins > f[0]) birr = f[1]; });
  return birr ? { birr: birr } : null;
}
/* Said why BEFORE the day started — the evening before, or that morning
   before 7:45 (the owner: "the note is enough"): `whyAt` is the server's
   time, set by Firestore (firestore.rules), so it cannot be backdated. */
function atToldBefore_(doc, schedule, day) {
  if (!doc || !doc.why || !doc.whyAt) return false;
  var at = doc.whyAt.getTime ? doc.whyAt.getTime() : new Date(doc.whyAt).getTime();
  if (!isFinite(at)) return false;
  var r = atRule_(schedule, day);
  /* the day's start, Addis (UTC+3) */
  var start = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), 0, r.start) - 3 * 3600000;
  return at < start;
}
var AT_PLACE_ = 'office';
var AT_WHY_ = ['visit', 'sick', 'leave', 'forgot', 'holiday', 'transport', 'other'];

/* the people who scan: `scan` in js/forms.js PEOPLE — a day there (Elyas
   and Ashenafi, 21 Oct 2026) is when they start: counted from it, as from
   their `from` (js/forms.js scanPerson) */
function atPeople_(schedule) {
  return ((schedule && schedule.people) || []).filter(function (p) { return p.scan && !p.company; }).map(function (p) {
    var s = typeof p.scan === 'string' ? p.scan : '';
    return s && (!p.from || p.from < s) ? Object.assign({}, p, { from: s }) : p;
  });
}

/* "1.2.3.4" stays; an IPv6 address becomes its first four groups */
function atAddr_(ip) {
  var s = String(ip || '').trim().toLowerCase();
  if (!s) return '';
  if (s.indexOf(',') !== -1) s = s.split(',')[0].trim();
  var v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (v4) return v4[1];
  if (s.indexOf(':') === -1) return '';
  /* expand "::" so the first four groups are the line's */
  var halves = s.split('::');
  var head = halves[0] ? halves[0].split(':') : [];
  var tail = halves.length > 1 && halves[1] ? halves[1].split(':') : [];
  var groups = halves.length > 1 ? head.concat(new Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), tail) : head;
  if (groups.length < 4) return '';
  return groups.slice(0, 4).map(function (g) { return String(parseInt(g || '0', 16).toString(16)); }).join(':') + '::/64';
}

/* the office's addresses, as the Chairman set them. A read that fails
   throws: "none set" said while the database was out sent the whole
   office to "the WiFi is not set up" (20 Oct 2026). */
function atWifi_() { return atWifiDoc_().ips; }
function atWifiDoc_() {
  var d = fsGet_('attendwifi/' + AT_PLACE_);
  var clean = function (a) { return (a || []).map(atAddr_).filter(function (x) { return x; }); };
  return { ips: clean(d && d.ips), ignored: clean(d && d.ignored), raw: (d && d.ips) || [] };
}

/* Klever's: an address saved, or one in the same block as a saved one
   (the first three numbers — 196.188.33.x). 21 Oct 2026: the line's
   address changed overnight, .67 → .79, and the whole office was refused
   until the new one was saved; the user chose to have a new address in the
   block taken by itself ("option 2"), the Chairman told on his page. An
   address he said is not ours never is. 'saved' | 'block' | ''. */
function atBlock_(a) {
  var m = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/.exec(String(a || ''));
  return m ? m[1] : '';
}
function atOurs_(addr, wifi, ignored) {
  if (!addr) return '';
  if (wifi.indexOf(addr) !== -1) return 'saved';
  if ((ignored || []).indexOf(addr) !== -1) return '';
  var b = atBlock_(addr);
  return b && wifi.some(function (w) { return atBlock_(w) === b; }) ? 'block' : '';
}

/* WHEN THE OFFICE WIFI HAS NO INTERNET (23 Oct 2026): nobody could load
   the page that morning, and when the line came back it was on a new
   address in another group (196.188.36.x). The user: "mobile data, then you
   check the location". A phone that is not on Klever's WiFi now sends where
   it is (js/app.js asks the phone); within AT_NEAR_M_ of the office, the
   phone sure of its place to AT_ACC_M_, the scan counts — `how: 'place'`.
   The office's spot is /attendspot/office, which the Chairman saves on his
   page standing at the office, or from a refused scan's place. A place is
   never used to save an address: on mobile data many phones share one. */
/* 500 m, not 200 (11 Dec 2026, the owner: "can we give more than 200 m,
   like 500 m, so the scan works"): phones indoors are often sure of their
   place only to a few hundred metres, and were refused at the door. */
var AT_NEAR_M_ = 500;
var AT_ACC_M_ = 500;
/* {lat, lng, acc} from the phone, or null */
function atLoc_(v) {
  if (!v || typeof v !== 'object') return null;
  var lat = Number(v.lat), lng = Number(v.lng), acc = Number(v.acc);
  if (!isFinite(lat) || !isFinite(lng) || !isFinite(acc)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || acc < 0 || acc > 100000 || (lat === 0 && lng === 0)) return null;
  return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, acc: Math.round(acc) };
}
/* the office's spot, as saved; null if none (a failed read throws, as atWifi_) */
function atSpot_() {
  var d = fsGet_('attendspot/' + AT_PLACE_);
  return d ? atLoc_({ lat: d.lat, lng: d.lng, acc: d.acc || 0 }) : null;
}
/* metres between two places */
function atDist_(a, b) {
  var r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
          Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)));
}
/* at the office by place: '' yes, else why not — 'no-spot' | 'loc-poor' | 'far' */
function atNear_(loc, spot) {
  if (!spot) return { why: 'no-spot' };
  var dist = atDist_(loc, spot);
  if (loc.acc > AT_ACC_M_) return { why: 'loc-poor', dist: dist };
  if (dist > AT_NEAR_M_) return { why: 'far', dist: dist };
  return { why: '', dist: dist };
}

/* A day the check-in is not counted (js/forms.js ATTEND_OFF — 20 Oct 2026,
   the database out until 10 AM): scans are kept, never late; no one is
   asked why. */
function atOff_(schedule, day) {
  var o = (schedule && schedule.attendOff) || {};
  return o[day] || null;
}

/* What the WhatsApp agent needs to answer at the door by itself when this
   script cannot (its database out, 20 Oct 2026): the office's addresses,
   who scans, the closed days and the days not counted, the next weeks.
   It goes back with every answer to the agent, which keeps it and never
   passes it to the phone (app/attend_local.py). */
function atConf_(schedule, wifi, ignored, spot) {
  var closed = [], off = [], day = todayAddis_();
  for (var i = 0; i < 45; i++) {
    var d = addDays_(day, i);
    if (holiday_(d)) closed.push(d);
  }
  Object.keys((schedule && schedule.attendOff) || {}).forEach(function (d) { if (d >= addDays_(day, -3)) off.push(d); });
  return { wifi: wifi, ignored: ignored || [], people: atPeople_(schedule).map(function (p) { return p.id; }), closed: closed, off: off,
           spot: spot ? { lat: spot.lat, lng: spot.lng } : null, near: AT_NEAR_M_, acc: AT_ACC_M_,
           /* when late starts, and what it costs (the 7:45 rule) — the agent answers with it */
           start: (schedule && schedule.attendStart) || AT_START_ };
}

/* minutes after midnight, Addis */
function atMinutes_(date) {
  var hm = Utilities.formatDate(date, tz_(), 'HH:mm');
  return Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
}
function atClock_(mins) {
  var h = Math.floor(mins / 60), m = mins % 60;
  return (h % 12 || 12) + ':' + ('0' + m).slice(-2) + (h < 12 ? ' AM' : ' PM');
}

/* From doPost: { kind:'attend', secret, ip, place } with the person's own
   sign-in token, already checked (`poster`). Returns the answer as JSON.

   `queued` (Wa.js 'wa-attend', 20 Oct 2026): a scan the agent checked and
   kept at the door while this script could not take it — the person
   (their token has expired by now; the secret says it is the agent's) and
   the time it was made, `at`. It counts at that time; one made earlier than
   a scan already here (the person scanned again once the site was back)
   takes its place. */
var AT_QUEUE_MAX_MS_ = 3 * 86400000;           /* kept longer by the agent: not taken */

/* WHEN THE SCAN BEGAN (11 Nov 2026, the user: "their scan takes minutes to
   load, like 5 min, and it registers that time … make their time the time
   they scan — but you won't confirm it without location"). That morning
   Abrham scanned at 8:03 and was counted at 8:06, Tsega 8:09 → 8:13,
   Biruktayet 8:11 → 8:18: the page loading on the office line, the phone
   finding where it is, "Try again" after a first try with no place. The
   phone now says how long ago its scan began (js/where.js kleverScanClock),
   the agent turns that into a time by its own clock — `began`, never more
   than AT_BACK_MS_ before the scan reached it — and the scan counts from
   then, still only when the WiFi or the place says the phone is here. A
   scan the agent kept comes with that time already (`at`) and how long the
   phone took (`wait`, seconds). `waitS` on the scan says it, for the
   Chairman's page. Returns the time to count from, or null: now. */
var AT_BACK_MS_ = 10 * 60000;                   /* app/attend_local.py AGO_MAX_S, js/where.js `back` */
function atBegan_(v, now) {
  var b = Number(v), n = now.getTime();
  if (!isFinite(b) || b <= 0 || b >= n) return null;
  /* a minute more than the agent allows: the scan's own trip from it to here */
  b = Math.max(b, n - AT_BACK_MS_ - 60000);
  var began = new Date(b);
  /* never onto the day before */
  if (Utilities.formatDate(began, tz_(), 'yyyy-MM-dd') !== Utilities.formatDate(now, tz_(), 'yyyy-MM-dd')) return null;
  return began;
}
function attendPost_(row, poster, queued) {
  var cfg;
  try { cfg = waConfig_(); } catch (e) { return JSON.stringify({ ok: false, why: 'unavailable' }); }
  /* only the agent knows the secret, so only the agent says where a scan came from */
  if (!cfg.secret || !waSame_(row.secret, cfg.secret)) return 'refused';
  try { return attendTake_(row, poster, queued); }
  catch (e) {
    /* the database could not be read or written: the agent keeps the scan */
    Logger.log('attend %s: %s', poster, e.message);
    return JSON.stringify({ ok: false, why: 'unavailable' });
  }
}
function attendTake_(row, poster, queued) {
  var addr = atAddr_(row.ip);
  var now = new Date(), waitS = 0;
  if (queued) {
    if (!/^[a-z0-9-]{2,60}$/.test(String(poster || ''))) return JSON.stringify({ ok: false, why: 'unknown' });
    var at = Number(row.at);
    if (!isFinite(at) || at > now.getTime() + 10 * 60000 || at < now.getTime() - AT_QUEUE_MAX_MS_) {
      return JSON.stringify({ ok: false, why: 'stale' });
    }
    now = new Date(Math.min(at, now.getTime()));
    /* `at` is when the scan began; the phone took this long to reach the agent */
    var wait = Number(row.wait);
    if (isFinite(wait) && wait >= 1) waitS = Math.round(Math.min(wait, AT_BACK_MS_ / 1000));
  } else {
    /* counted from when the scan began (atBegan_) */
    var began = atBegan_(row.began, now);
    if (began) { waitS = Math.round((now.getTime() - began.getTime()) / 1000); now = began; }
  }
  var day = Utilities.formatDate(now, tz_(), 'yyyy-MM-dd'), mins = atMinutes_(now);
  var schedule = loadSchedule_();
  var w = atWifiDoc_(), wifi = w.ips, spot = atSpot_();
  var conf = atConf_(schedule, wifi, w.ignored, spot);
  function reply(o) { o.conf = conf; return JSON.stringify(o); }
  var me = (schedule.people || []).filter(function (p) { return p.id === poster; })[0];
  var scans = poster === 'chairman' || (me && me.scan && !me.company);
  if (!scans) return reply({ ok: false, why: 'not-office' });
  var ours = atOurs_(addr, wifi, w.ignored);
  if (ours === 'block') {
    /* the line's new address: saved, newest first, and said on his page */
    try {
      fsUpdate_('attendwifi/' + AT_PLACE_, { ips: [addr].concat(w.raw.filter(function (x) { return atAddr_(x) !== addr; })).slice(0, 4),
                                            auto: { ip: addr, at: new Date(), person: poster, hm: atClock_(mins), day: day } });
      conf = atConf_(schedule, [addr].concat(wifi).slice(0, 4), w.ignored, spot);
    } catch (e) { Logger.log('attend: saving %s: %s', addr, e.message); }
  }
  /* not on the WiFi: where the phone is, if it said (23 Oct 2026) */
  var loc = ours ? null : atLoc_(row.loc), near = loc ? atNear_(loc, spot) : null;
  if (!ours && !(near && !near.why)) {
    /* kept, so the Chairman can say "this is Klever's WiFi" — or, from its
       place, "this is the office" */
    if (addr || loc) {
      var fail = { person: poster, day: day, ip: addr, at: now, hm: atClock_(mins), wifiSet: wifi.length > 0 };
      if (loc) { fail.loc = loc; if (near.dist !== undefined) fail.dist = near.dist; }
      try { fsPut_('attendfail/' + day + '_' + poster, fail); }
      catch (e) { Logger.log('attendfail: %s', e.message); }
    }
    var no = { ok: false, why: loc ? near.why : (wifi.length ? 'not-wifi' : 'no-wifi-set'), ip: addr };
    if (loc) { no.acc = loc.acc; if (near.dist !== undefined) no.dist = near.dist; }
    if (poster === 'chairman') no.chairman = true;
    return reply(no);
  }
  if (poster === 'chairman') {
    var yes = { ok: true, chairman: true, ip: addr };
    if (near) { yes.place = true; yes.dist = near.dist; yes.acc = loc.acc; }
    return reply(yes);
  }
  if (dow_(day) === 0) return reply({ ok: false, why: 'sunday' });
  if (holiday_(day)) return reply({ ok: false, why: 'holiday', name: holiday_(day).en, nameAm: holiday_(day).am || '' });
  var path = 'attend/' + day + '_' + poster;
  var had = fsGet_(path);
  if (had && had.scanAt && !(queued && now.getTime() < new Date(had.scanAt).getTime())) {
    return reply({ ok: true, already: true, at: had.hm, late: !!had.late, minsLate: had.minsLate || 0 });
  }
  /* late after the day's start and its grace (the 7:45 rule from 17 Dec 2026) */
  var rule = atRule_(schedule, day);
  var late = mins > rule.lateAfter && !atOff_(schedule, day);
  var scan = { person: poster, day: day, place: AT_PLACE_, scanAt: now, hm: atClock_(mins), late: late,
               minsLate: late ? mins - rule.start : 0, ip: addr };
  /* counted by where the phone was, not the WiFi */
  if (near) { scan.how = 'place'; scan.dist = near.dist; scan.acc = loc.acc; }
  /* counted from when the scan began: the place came this many seconds later */
  if (waitS >= 1) scan.waitS = waitS;
  /* taken at the door by the agent, handed over later — or refused at
     first, its address (or the office's place) saved since (attendFailWatch_) */
  if (queued) { scan.queued = true; scan.sentAt = new Date(); }
  if (queued === 'wifi') scan.wifiLater = true;
  /* a reason she gave before scanning (forgot, then came) stays */
  if (had) fsUpdate_(path, scan); else fsPut_(path, scan);
  var ans = { ok: true, at: scan.hm, late: late, minsLate: scan.minsLate };
  if (near) { ans.place = true; ans.dist = near.dist; }
  /* what it costs, said at the door — unless they said why before 7:45 */
  if (late && rule.fines) {
    ans.start = atClock_(rule.start).replace(/ AM$/, '');
    if (atToldBefore_(had, schedule, day)) ans.told = true;
    else {
      var fine = atFine_(schedule, day, mins);
      if (fine && fine.half) ans.half = true; else if (fine) ans.fine = fine.birr;
    }
  }
  return reply(ans);
}

/* A refused scan counts once its address is Klever's WiFi. 21 Oct 2026:
   the line's address changed overnight (196.188.33.67 → .79) and the
   five who scanned on time from 7:33 were refused until the new one was
   saved; the user: "count refused scans once fixed". So when the list of
   addresses changes (the Chairman's "This is Klever's WiFi"), the last
   three days' refused scans from an address now on it are taken as scans
   at their own time — on time if they were — and marked counted. The same
   when the office's place is saved (23 Oct 2026): a refused scan that said
   where it was, within reach of it, counts at its own time. Two reads a
   watch while neither changes. From the watch (Agents.js). */
function attendFailWatch_() {
  var props = PropertiesService.getScriptProperties();
  var w = atWifiDoc_(), wifi = w.ips, spot = atSpot_();
  /* the reach is in the key too: when it grows (200 → 500 m, 11 Dec 2026) the
     last three days' scans refused as too far or too unsure are looked at again */
  var key = wifi.slice().sort().join(',') + (spot ? '|' + spot.lat + ',' + spot.lng + '|' + AT_NEAR_M_ + '/' + AT_ACC_M_ : '');
  if ((!wifi.length && !spot) || prop_('ATTEND_WIFI_SEEN', '') === key) return { taken: 0 };
  var since = addDays_(todayAddis_(), -3), out = { taken: 0, left: 0 };
  var fails = fsQuery_('attendfail', [['day', 'GREATER_THAN_OR_EQUAL', since]], 'day');
  fails.forEach(function (f) {
    if (f.counted || !f.person || !f.day) return;
    var byWifi = !!atOurs_(atAddr_(f.ip), wifi, w.ignored);
    var loc = byWifi ? null : atLoc_(f.loc);
    if (!byWifi && !(loc && !atNear_(loc, spot).why)) return;
    var at = f.at && f.at.getTime ? f.at.getTime() : new Date(f.at).getTime();
    var res;
    try { res = JSON.parse(attendTake_({ ip: f.ip, at: at, loc: loc }, f.person, byWifi ? 'wifi' : 'place')); }
    catch (e) { Logger.log('attend fail %s_%s: %s', f.day, f.person, e.message); out.left++; return; }
    if (res.why === 'unavailable') { out.left++; return; }
    fsUpdate_('attendfail/' + f.day + '_' + f.person, { counted: new Date(), countedAs: res.ok ? 'scan' : String(res.why || '') });
    if (res.ok) out.taken++;
  });
  /* tried again next watch if any could not be taken */
  if (!out.left) props.setProperty('ATTEND_WIFI_SEEN', key);
  return out;
}

/* One day, person by person: on time / late / no scan, and why. The
   office's people unless others are given (the factory gate, Gate.js). A
   scan Amaha or the Chairman said was not this person counts as none; a
   tapped name not looked at yet is said so. */
/* The arrival that counts on a day's document: the scan — or, when Amaha
   said a tapped name was someone else, the person's own face seen later
   (`face`, Gate.js), or none. */
function atEffective_(d) {
  if (!d || d.check !== 'not') return d || {};
  var f = d.face;
  return f && f.at ? { scanAt: f.at, hm: f.hm, late: !!f.late, minsLate: f.minsLate || 0, how: 'face', why: d.why, note: d.note }
                   : { why: d.why, note: d.note };
}
function attendDay_(schedule, day, docs, people) {
  var by = {};
  (docs || []).forEach(function (d) { if (d.day === day) by[d.person] = d; });
  /* from the day they started to the last day they worked (a worker Amaha
     marked as left, 17 Oct 2026) */
  return (people || atPeople_(schedule)).filter(function (p) { return (!p.from || p.from <= day) && (!p.left || p.left >= day); }).map(function (p) {
    var raw = by[p.id] || {}, d = atEffective_(raw);
    var scanned = !!d.scanAt;
    var r = { id: p.id, name: p.en,
              status: scanned ? (d.late ? 'late' : 'on time') : 'no scan',
              at: scanned ? d.hm || null : null, minutes_late: scanned && d.late ? d.minsLate : 0,
              why: d.why || null, note: d.note || null };
    if (scanned && d.how === 'place') r.checked_in_by_location_not_wifi = true;
    /* the 7:45 rule, the office's only (the gate passes its own people):
       said why before the day started — not late, no fine */
    if (people || !scanned || !d.late) { /* nothing */ }
    else if (atToldBefore_(raw, schedule, day)) r.told_why_before_start_no_fine = true;
    else if (d.scanAt) {
      var fine = atFine_(schedule, day, atMinutes_(d.scanAt.getTime ? d.scanAt : new Date(d.scanAt)));
      if (fine) r.fine = fine.half ? 'half a day of salary' : fine.birr + ' Birr';
    }
    if (scanned && raw.check === 'open') r.name_tapped_picture_not_checked_yet = true;
    if (raw.check === 'open' && raw.face) r.own_face_also_seen_at = raw.face.hm;
    if (raw.check === 'not') r.tapped_scan_was_someone_else = true;
    return r;
  });
}

/* The Ethiopian date of a yyyy-mm-dd — the month the office counts its
   days by (js/app.js toEthiopian, the same arithmetic) */
var AT_ETH_MONTHS_ = ['Meskerem', 'Tikimt', 'Hidar', 'Tahsas', 'Tir', 'Yekatit', 'Megabit', 'Miyazya', 'Ginbot',
                      'Sene', 'Hamle', 'Nehase', 'Pagume'];
function atEth_(ymd) {
  var y = Number(ymd.slice(0, 4)), m = Number(ymd.slice(5, 7)), day = Number(ymd.slice(8, 10));
  var a = Math.floor((14 - m) / 12), yy = y + 4800 - a, mm = m + 12 * a - 3;
  var jdn = day + Math.floor((153 * mm + 2) / 5) + 365 * yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) - 32045;
  var k = jdn - 1723856, r = k % 1461, n = (r % 365) + 365 * Math.floor(r / 1460);
  return { y: 4 * Math.floor(k / 1461) + Math.floor(r / 365) - Math.floor(r / 1460), m: Math.floor(n / 30) + 1, d: (n % 30) + 1 };
}

/* For the morning reading and for Ask: the day, and the month so far */
function attendFacts_(day) {
  var schedule = loadSchedule_();
  if (dow_(day) === 0) return { day: day, note: 'Sunday — no check-in' };
  if (holiday_(day)) return { day: day, note: 'Holiday (' + holiday_(day).en + ') — no check-in' };
  /* the Ethiopian month, as each person and the Chairman see it */
  var eth = atEth_(day);
  var monthStart = addDays_(day, -(eth.d - 1));
  if (monthStart < AT_FROM_) monthStart = AT_FROM_;
  if (day < AT_FROM_) return { day: day, note: 'Office check-in starts ' + AT_FROM_ };
  var docs = tryQuery_('attend', [['day', 'GREATER_THAN_OR_EQUAL', monthStart], ['day', 'LESS_THAN_OR_EQUAL', day]], 'day');
  var month = {};
  var days = [];
  for (var d = monthStart; d <= day; d = addDays_(d, 1)) if (!closed_(d) && !atOff_(schedule, d)) days.push(d);
  days.forEach(function (d) {
    attendDay_(schedule, d, docs).forEach(function (r) {
      var m = month[r.id] || (month[r.id] = { name: r.name, on_time: 0, late: 0, no_scan: 0, late_or_missing_days: [] });
      if (r.status === 'on time') m.on_time++;
      else {
        if (r.status === 'late') m.late++; else m.no_scan++;
        m.late_or_missing_days.push(d + ': ' + r.status + (r.at ? ' ' + r.at : '') + (r.why ? ' — ' + r.why + (r.note ? ' (' + r.note + ')' : '') : ' — no reason given'));
      }
    });
  });
  var rule = atRule_(schedule, day);
  return {
    how: 'Office staff scan the QR at the office door on Klever WiFi when they arrive; ' +
         (rule.fines
           ? 'the day starts at ' + atClock_(rule.start) + ', late from ' + atClock_(rule.lateAfter + 1) + ' (the 7:45 rule, from ' + rule.from + '). ' +
             'Late costs 50 Birr to 8:15, 100 to 8:45, 200 to 9:15, half a day of salary after 9:15 — unless the person said why on their page before 7:45; ' +
             'late 3 times in one week loses the month\'s tier bonus. '
           : 'late after 8:00 AM. ') +
         'When the WiFi has no internet they scan on mobile data and the phone location is checked (within ' + AT_NEAR_M_ + ' m of the office). ' +
         (rule.fines ? '' : 'No money is taken for it; ') + 'a person who did not scan or was late says why on their page.',
    day: day, today: attendDay_(schedule, day, docs),
    today_not_counted: atOff_(schedule, day) ? 'Not counted today (' + atOff_(schedule, day).en + '): no one is late or missing' : undefined,
    month: AT_ETH_MONTHS_[eth.m - 1] + ' ' + eth.y + ' (Ethiopian calendar), counted from ' + monthStart,
    month_so_far: Object.keys(month).map(function (k) { return month[k]; })
  };
}
