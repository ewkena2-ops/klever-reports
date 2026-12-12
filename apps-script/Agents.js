/* Klever — the fifteen daily agents.

   HOW THIS IS PUT TOGETHER, AND WHY
   The day's reports are read once. Every number each agent needs is then
   worked out here, in code — counts, rates, totals, who was due and who
   filed. Only after that does a model see anything, and what it sees is a
   short block of finished facts rather than a pile of raw fields.

   That split is the whole design. Arithmetic is not a thing to ask a model
   for: it will eventually get one wrong, and here the wrong ones cost people
   money or send the Chairman after the wrong person. What a model is for is
   the sentence after the number — this is the third day running, these two
   reports cannot both be true, nobody has mentioned the thing everyone is
   working around.

   Fourteen agents run at once, in one UrlFetchApp.fetchAll, because fourteen
   calls one after another would sit near the six-minute execution limit and
   eventually cross it. The fifteenth reads the other fourteen and writes the
   Chairman his brief, so it has to run after them.

   WHEN IT RUNS
   Every morning at six, on yesterday. By then the day is closed: anything
   filed before midnight is in, late or not, and the ledger has charged what
   the letters say. The brief is in the Chairman's inbox by seven. The
   “Analyse now” button on his page runs the same agents on today so far,
   and says so — nothing is charged from that run.

   A WEEK, NOT A DAY
   Each agent also sees the six days before, worked out in code: the same
   figure day by day, its average, and who has missed the same report more
   than once. A model given only today cannot say “third day running”, and
   that is most of what is worth saying.

   ADDING AN AGENT
   Add an entry to AGENTS. It needs an id, a title in both languages, a facts
   function that returns an object of already-computed numbers, and the
   question to ask about them. Nothing else in this file changes.

   SET UP: the same Script Properties as the ledger — CLAUDE_KEY and/or GEMINI_KEY (see Brain.js),
   FIREBASE_WEB_KEY, LEDGER_PASSWORD — then setupTriggers() once (Agent.js). */

/* ------------------------------------------------------------------ *
 *  Small helpers                                                      *
 * ------------------------------------------------------------------ */

function n_(v) {
  if (v == null || v === '') return 0;
  var x = Number(String(v).replace(/[^0-9.\-]/g, ''));
  return isNaN(x) ? 0 : x;
}
function blank_(v) { return v == null || String(v).trim() === ''; }
/* One answer from a report, as a number — or null when it was not given.
   A question left blank is not a zero. The first real report read here left
   "messages waiting over 2 hours" and "complaints" empty, n_() made both 0,
   and the morning email said every WhatsApp inquiry was answered and nobody
   complained. Nobody had said either. Every figure an agent is shown is read
   through this, so the same goes for a report that was never filed ({}). */
function a_(v, field) {
  var x = (v || {})[field];
  return blank_(x) ? null : n_(x);
}
/* the same for a yes/no question: true, false, or null for not answered —
   a blank is not a "no" */
function ay_(v, field) {
  var x = (v || {})[field];
  return blank_(x) ? null : yes_(x);
}
/* A two-box answer — "8 / 10" — is filed as field__a and field__b. Read
   as one number it was always 0 (answered within the hour, three quotes,
   called before arrival all read nothing). Both numbers, or null; a box left
   empty is null, and a first box bigger than the second (11 of 10) cannot be
   right and says so. */
function pair_(v, id) {
  var a = a_(v, id + '__a'), b = a_(v, id + '__b');
  if (a === null && b === null) return null;
  var out = { done: a, of: b };
  if (a !== null && b !== null && a > b) out.cannot_be_right = 'the first box is bigger than the second';
  return out;
}
/* Ephrata's expected collections: the total, by what the payment is for
   and by when, and the list itself. */
function expectedOf_(v) {
  var rows = Object.prototype.toString.call((v || {}).expected_list) === '[object Array]' ? v.expected_list : [];
  var out = { total: 0, by_type: {}, by_when: {}, payments: [] };
  rows.forEach(function (r) {
    if (!r || (!r.cust && !r.amount)) return;
    var x = n_(r.amount);
    out.total += x;
    out.by_type[r.kind || 'not said'] = (out.by_type[r.kind || 'not said'] || 0) + x;
    out.by_when[r.when || 'not said'] = (out.by_when[r.when || 'not said'] || 0) + x;
    out.payments.push({ client: r.cust || '', for: r.kind || '', birr: x, when: r.when || '' });
  });
  /* a row with only "Settlement" picked in it is a list not filled in, and
     reads as "nothing expected" if it is handed over as a total of 0 */
  return out.payments.length ? out : null;
}
function yes_(v) {
  return String(v == null ? '' : v).toLowerCase().indexOf('y') === 0;
}
/* one filed report, or null if it never arrived. If it was filed twice — a
   correction — the later one holds the figures to believe. */
function got_(filed, reportId) {
  var hit = null;
  for (var i = 0; i < filed.length; i++) if (filed[i].report === reportId) hit = filed[i];
  return hit;
}
/* THE SALESPEOPLE'S OWN FIGURES, ADDED UP (8 Oct 2026). Leads, and whether
   they were called, are reported by the person who took them; Ephrata used
   to re-type the total and the two disagreed. null when not one of them has
   filed it — nobody said zero, so no agent is told zero. */
/* the last filing of each report — a correction stands in for the first,
   it is not added to it (the bug hunt, 15 Oct 2026) */
function salesSum_(d, field) {
  var any = false, total = 0;
  latestFiled_(d || {}).forEach(function (f) {
    if (!/-sales-daily$/.test(String(f.report || ''))) return;
    var v = a_(f.fields || {}, field);
    if (v !== null) { any = true; total += v; }
  });
  return any ? total : null;
}
function salesPair_(d, field) {
  var any = false, done = 0, of = 0, bad = 0;
  latestFiled_(d || {}).forEach(function (f) {
    if (!/-sales-daily$/.test(String(f.report || ''))) return;
    var p = pair_(f.fields || {}, field);
    if (!p || p.done === null || p.of === null) return;
    /* 11 called out of 10 cannot be right: it is left out of the total, and
       said to be, rather than quietly making the total wrong */
    if (p.cannot_be_right) { bad++; return; }
    any = true; done += p.done; of += p.of;
  });
  if (!any) return bad ? { cannot_be_right: bad + ' report(s) answered this in a way that cannot be right' } : null;
  var out = { done: done, of: of };
  if (bad) out.reports_left_out_as_impossible = bad;
  return out;
}
/* the same, for each of the last seven days, oldest first */
function salesSeries_(d, field) {
  var out = [];
  for (var i = 6; i >= 0; i--) {
    var day = addDays_(d.day, -i), t = null, last = {};
    (d.recent || []).forEach(function (f) {
      if (!/-sales-daily$/.test(String(f.report || '')) || f.day !== day) return;
      last[f.report] = f;
    });
    Object.keys(last).forEach(function (r) {
      var x = a_(last[r].fields || {}, field);
      if (x !== null) t = (t === null ? 0 : t) + x;
    });
    out.push(t);
  }
  return out;
}
function vals_(filed, reportId) {
  var f = got_(filed, reportId);
  return f ? (f.fields || {}) : {};
}
/* rows of a table or grid field, whatever shape they came back in */
function rows_(v) {
  if (!v) return [];
  if (Object.prototype.toString.call(v) === '[object Array]') return v;
  var out = [];
  Object.keys(v).forEach(function (k) { out.push(v[k]); });
  return out;
}
/* Frewoyni's sites (24 Oct 2026): the list carried from her earlier
   reports and the new ones, in the words she tapped (picks are filed as
   codes) */
function rvSites_(v) {
  var def = null;
  try { def = fieldDef_(loadSchedule_(), 'frewoyni-daily', 'w_sites'); } catch (e) { def = null; }
  var cols = (def && def.cols) || [], out = [];
  rows_(v.w_sites_back).concat(rows_(v.w_sites)).forEach(function (r) {
    if (!r || blank_(r.job)) return;
    var o = { site: String(r.job).trim() };
    cols.forEach(function (c) {
      if (c.id !== 'job' && !blank_(r[c.id])) o[c.id] = said_(c, r[c.id]) + otherSaid_(r, c.id);
    });
    out.push(o);
  });
  return out;
}
/* A number from a report that was never filed is not zero, it is unknown.
   n_() cannot tell those apart and will hand a model a confident 0, which it
   will then reason from — "Mahelet recorded zero production" when Mahelet
   recorded nothing at all. Use this wherever an absent figure would be read
   as a real one, above all when comparing two people's reports. */
function nOrNull_(filed, reportId, field) {
  var f = got_(filed, reportId);
  return f ? a_(f.fields, field) : null;
}
/* every report that was due today and did not arrive */
function notFiled_(d) {
  return d.ledger.filter(function (l) { return l.status === 'MISSING'; })
                 .map(function (l) { return l.person + ' — ' + l.report; });
}
/* Mid-day: how many are in, which are past their deadline, and which are
   still to come. The list used to be only those past their deadline, under
   "not in yet"; with one name on it the model took everyone else as filed. */
function soFar_(d) {
  var filed = 0, notDue = [], week = [];
  d.ledger.forEach(function (l) {
    if (l.status === 'On time' || l.status === 'LATE') filed++;
    else if (l.status === 'NOT DUE YET') notDue.push(l.person + ' — ' + l.report);
    else if (l.status === 'NOT IN YET') week.push(l.person + ' — ' + l.report);
  });
  return [
    'Filed so far: ' + filed + ' of the ' + d.ledger.length + ' reports due today.',
    'Past their deadline and not in: ' + (notFiled_(d).join('; ') || 'none'),
    'Not due yet — the deadline is later today, so not filed, and not late or missing either: ' +
      (notDue.join('; ') || 'none')
  ].concat(week.length ? ['Weekly, past its day but still to come this week (not missing yet): ' +
                          week.join('; ')] : []).join('\n');
}
/* Reports that arrived with questions left empty, and how many. The phone
   counts them when it sends ("18 not answered" among the flags); a report
   sent before that count existed says nothing and is taken as complete. */
/* The filings of the day that count: the last of each report. A correction is
   a second filing (nothing filed can be changed), and got_ already believes
   the later one; what was blank or wrong in the first must not be reported
   once it has been corrected. */
function latestFiled_(d) {
  var by = {}, order = [];
  (d.filed || []).forEach(function (f) {
    if (!(f.report in by)) order.push(f.report);
    by[f.report] = f;
  });
  return order.map(function (r) { return by[r]; });
}
function leftBlank_(d) {
  var out = [];
  latestFiled_(d).forEach(function (f) {
    var n = 0;
    (f.flags || []).forEach(function (x) {
      var m = /^(\d+)\s/.exec(String(x));
      if (m && /not answered|ያልተመለሱ/.test(String(x))) n = Number(m[1]);
    });
    if (n) out.push((d.names && d.names[f.person] || f.person) + ' — ' + reportName_(d, f.report) +
                    ': ' + n + ' question' + (n > 1 ? 's' : '') + ' left blank');
  });
  return out;
}
function reportName_(d, id) {
  var hit = id;
  ((d.schedule && d.schedule.reports) || []).forEach(function (r) { if (r.id === id) hit = r.en; });
  return hit;
}
/* What people wrote, as well as the figures. Every reader used to be handed
   numbers only: the first full report read (5 Oct 2026) asked the Chairman
   for a decision, left 100,000 Birr in cash in the safe overnight and named
   a 12% rise in a supplier's price — all written down, none of it a figure,
   and the AI said nothing of any of it. Each reader now also gets the
   written answers, the yes/no answers and the tables of the reports it
   covers (`said` on the agent), each answer beside its question. A follow-up
   that was not shown never arrives: the form drops it when it sends. */
function saidIn_(d, ids) {
  var out = [];
  latestFiled_(d).forEach(function (f) {
    if (ids.indexOf(f.report) === -1) return;
    var rep = null;
    ((d.schedule && d.schedule.reports) || []).forEach(function (r) { if (r.id === f.report) rep = r; });
    if (!rep) return;
    var v = f.fields || {}, lines = [];
    (rep.sections || []).forEach(function (sec) {
      (sec.fields || []).forEach(function (q) {
        var x = v[q.id];
        if (q.t === 'area' || q.t === 'text') {
          if (!blank_(x)) lines.push(q.en + ' — ' + String(x).trim());
        } else if (q.t === 'yesno' || q.t === 'choice') {
          if (!blank_(x)) lines.push(q.en + ' — ' + said_(q, x) + otherSaid_(v, q.id));
        } else if (q.t === 'table') {
          var rows = [];
          rows_(x).forEach(function (row) {
            var cells = [], typed = false;
            (q.cols || []).forEach(function (c) {
              if (!row || blank_(row[c.id])) return;
              var ow = otherSaid_(row, c.id);
              cells.push(c.en + ': ' + said_(c, row[c.id]) + ow);
              /* a row with only a choice picked in it is a row not filled in —
                 unless "Other" was picked and what it is was written */
              if ((c.t !== 'choice' && c.t !== 'yesno') || ow) typed = true;
            });
            if (typed) rows.push(cells.join(', '));
          });
          if (rows.length) lines.push(q.en + ' — ' + rows.join(' | '));
        }
      });
    });
    if (lines.length) {
      out.push(((d.names && d.names[f.person]) || f.person) + ' — ' + rep.en + ':\n' +
               lines.map(function (l) { return '- ' + l; }).join('\n'));
    }
  });
  return out;
}
/* "Other" on a pick-list, and the words written for what it is: filed
   beside the pick under <id>__other (js/app.js otherBox, 12 Oct 2026) */
function otherSaid_(row, id) {
  var w = row && /^other$/i.test(String(row[id] == null ? '' : row[id])) ? String(row[id + '__other'] || '').trim() : '';
  return w ? ': ' + w : '';
}
/* an answer as the person saw it: the words of the option they picked, Birr
   with its thousands */
function said_(q, x) {
  var hit = null;
  (q.opts || []).forEach(function (o) { if (o.v === x) hit = o.en; });
  if (hit) return hit;
  if (q.t === 'money' && !isNaN(Number(x)) && String(x).trim() !== '') return fmt_(Number(x)) + ' Birr';
  return String(x).trim();
}
function saidBlock_(agent, d) {
  var said = agent.said ? saidIn_(d, agent.said) : [];
  if (!said.length) return '';
  return '\nWHAT THEY WROTE — the written answers in the reports you cover, in their own words. ' +
    'Read them as closely as the figures: a problem they name, money not banked, a price that ' +
    'moved, help they need from someone, a customer kept waiting. Say what it means for your ' +
    'subject; do not copy it out, and leave what belongs to another subject alone. Words are ' +
    'not checked the way figures are — where words and a figure disagree, say so.\n\n' +
    said.join('\n\n');
}
/* Decisions asked of the Chairman in today's reports, word for word. Ten
   Klever forms ask "Do you need a decision from the Chairman?", and
   Rovestone's asks it too; until 5 Oct 2026 only the Rovestone reader saw
   the answer, and none of them reached his brief. */
/* A rule broken today, or someone pushing to break one: the answers that
   say so, found in code, with the person's own words. They always go in the
   Chairman's brief (his decision, 5 Oct 2026) — the full-day test had Amaha
   asking Wude to pass a chipped door, and the brief, choosing by money, left
   it out. These are about whether the work and the reports can be trusted.
   kit/facts_audit.js checks every question here is still on its form. */
var BROKEN_ = [
  { r:'wude-daily', f:'pr_any', is:'yes', say:['pr_what'], named:'pr_who', what:'Someone pressured QC to pass a defective product' },
  { r:'wude-daily', f:'d_released', pos:true, say:['d_released_what'], what:'Defective items got into finished goods' },
  { r:'wude-daily', f:'i_all', is:'no', say:['i_all_why'], what:'Jobs were released without a full QC inspection' },
  { r:'liu-daily', f:'resist', is:'yes', say:['resist_what'], what:'Someone refused or worked around an operations rule' },
  { r:'liu-daily', f:'mat_out_signed', is:'no', say:['mat_out_unsigned'], what:'Material left the store without approval' },
  { r:'alemaya-daily', f:'iss_approved', is:'no', say:['iss_approved_why'], what:'Material was issued without Mahelet\u2019s signed approval' },
  { r:'alemaya-daily', f:'sec_theft', is:'yes', say:['sec_theft_what'], what:'Something was stolen or taken out without permission' },
  { r:'amaha-daily', f:'u_any', is:'yes', say:['u_what'], what:'Something was made or sent out without all four confirmations' },
  { r:'amaha-daily', f:'ws_thrown', is:'yes', say:['ws_thrown_what'], what:'Reusable material was thrown away without being recorded' },
  { r:'amaha-daily', f:'mp_safety', is:'yes', say:['mp_safety_what'], what:'Someone was hurt, or worked without safety gear' },
  { r:'getachew-daily', f:'chq_confirmed', is:'no', say:['chq_confirmed_why'], what:'A cheque went out before Selam confirmed the funds' },
  { r:'getachew-daily', f:'chq_match', is:'no', say:['chq_match_why'], what:'A cheque was not for the approved amount or supplier' },
  { r:'getachew-daily', f:'p_subok', is:'no', when:'p_sub', say:['p_sub_what'], what:'Material was swapped for a cheaper one without Wude\u2019s approval' },
  { r:'betty-daily', f:'discrepancy', is:'yes', say:['discrepancy_what'], what:'Cash did not match' },
  { r:'betty-daily', f:'zz_confirmed', is:'no', say:['zz_confirmed_why'], what:'A cheque was written before its funds were confirmed' },
  { r:'betty-daily', f:'zz_disc', pos:true, say:['zz_disc_what'], what:'A ZamZam payment did not match' }
];
function rulesBroken_(d) {
  var out = [];
  var last = {};
  latestFiled_(d).forEach(function (f) { last[f.report] = f; });
  BROKEN_.forEach(function (b) {
    var f = last[b.r];
    if (!f) return;
    var v = f.fields || {};
    if (b.when && !yes_(v[b.when])) return;
    var hit = b.pos ? (a_(v, b.f) || 0) > 0
                    : !blank_(v[b.f]) && String(v[b.f]).trim().toLowerCase() === b.is;
    if (!hit) return;
    var words = (b.say || []).filter(function (k) { return !blank_(v[k]); })
                             .map(function (k) { return String(v[k]).trim(); });
    var hit2 = { what: b.what, reported_by: (d.names && d.names[f.person]) || f.person,
                 report: reportName_(d, b.r), their_words: words.join(' — ') || 'no detail given' };
    /* the person they name, apart from their words — appended, a name read
       as the speaker ("… I refused and failed it. — Amaha") */
    if (b.named && !blank_(v[b.named])) hit2.person_named = String(v[b.named]).trim();
    out.push(hit2);
  });
  return out;
}
/* What each person wrote about waiting on, or needing, someone else — every
   report, every department, and Rovestone. Read side by side, two people
   waiting on each other over the same thing show; in the full-day test
   Rovestone waited on Klever's drawings and Klever's designer on Rovestone's
   signed changes, both since 28 Sep, and nothing put the two together. */
var WAIT_FIELDS_ = ['need_help', 'n_support', 'k_waiting', 'd_waiting_who', 'cp_48_why', 'quotes_late_why',
                    'visits_late_why', 'b_short_what', 'shortage_hit', 'sh_flagged_who', 'pl_open_why',
                    'need_lead_what', 'need_elyas_what', 'need_chair_what', 'p_chair_what'];
function waitsOn_(d) {
  var out = [];
  latestFiled_(d).forEach(function (f) {
    var v = f.fields || {}, rep = null;
    ((d.schedule && d.schedule.reports) || []).forEach(function (r) { if (r.id === f.report) rep = r; });
    if (!rep) return;
    (rep.sections || []).forEach(function (sec) {
      (sec.fields || []).forEach(function (q) {
        if (WAIT_FIELDS_.indexOf(q.id) === -1 || blank_(v[q.id])) return;
        out.push({ who: (d.names && d.names[f.person]) || f.person, report: rep.en,
                   asked: q.en, wrote: String(v[q.id]).trim() });
      });
    });
  });
  return out;
}
function askedOfChair_(d) {
  var out = [];
  latestFiled_(d).forEach(function (f) {
    var v = f.fields || {};
    Object.keys(v).forEach(function (k) {
      /* Frewoyni's Rovestone form names it p_chair_what */
      if (/(need_chair_what|p_chair_what)$/.test(k) && !blank_(v[k])) {
        out.push({ who: (d.names && d.names[f.person]) || f.person,
                   report: reportName_(d, f.report), asks: String(v[k]).trim() });
      }
    });
  });
  return out;
}
/* Answers that cannot be right as written, found in code by the same check
   the form runs (oddFigures in forms.js) — 11 called within the hour out of
   10 new leads, sources adding up to 33 under a total of 25. A model handed
   those figures reasons from them; it is handed this list instead, and told
   the figures need checking with the person before anything is built on them. */
function oddIn_(d) {
  var odd = d.schedule && d.schedule.odd, out = [];
  if (typeof odd !== 'function') return out;
  latestFiled_(d).forEach(function (f) {
    var rep = null;
    (d.schedule.reports || []).forEach(function (r) { if (r.id === f.report) rep = r; });
    if (!rep) return;
    var found = [];
    try { found = odd(rep, f.fields || {}); } catch (e) { found = []; }
    found.forEach(function (o) {
      out.push({ who: (d.names && d.names[f.person]) || f.person, report: rep.en, what: o.en });
    });
  });
  return out;
}
/* The latest answer to any of these report/field pairs in the week, with the
   day it was given: {day: 'Sat 26 Sep', birr, from, below_floor}, or null. */
function lastKnown_(d, pairs, floor) {
  var hit = null;
  (d.recent || []).forEach(function (f) {
    if (f.day > d.day) return;
    pairs.forEach(function (p) {
      if (f.report !== p[0]) return;
      var x = a_(f.fields, p[1]);
      if (x !== null && (!hit || f.at.getTime() >= hit.at.getTime())) hit = { at: f.at, day: f.day, birr: x, rid: f.report };
    });
  });
  if (!hit) return null;
  return { day: Utilities.formatDate(new Date(hit.day + 'T12:00:00' + ADDIS_), tz_(), 'EEE d MMM'),
           birr: hit.birr, from: reportName_(d, hit.rid),
           below_floor: floor != null ? hit.birr < floor : null };
}
function pctOf_(part, whole) {
  if (part === null || whole === null || !whole) return null;
  return Math.round((part / whole) * 1000) / 10;
}

/* The same figure on each of the seven days ending today, oldest first.
   null is a day it was owed and not reported, which is not a zero — the same
   distinction as nOrNull_, carried across a week. 'not due' is a day nobody
   owed it: a Sunday, or a day the letter excuses. The first live run read a
   Sunday's null as a second missed store report; the two have to look
   different.

   Two more that are not a miss either. 'not answered' is a day the report
   came in with this question left blank. 'not tracked' is a day before the
   ledger began keeping count (no ledger for it): the first reading called
   the same run of empty days "six in a row" in one paragraph and "four" in
   the next, because the week here reached back past the first ledger and the
   compliance count did not. A miss is now only what the ledger recorded. */
function series_(d, reportId, field) {
  var rep = null;
  ((d.schedule && d.schedule.reports) || []).forEach(function (r) { if (r.id === reportId) rep = r; });
  var kept = {};
  (d.before || []).forEach(function (doc) { kept[doc.day] = true; });
  var out = [];
  for (var i = 6; i >= 0; i--) {
    var day = addDays_(d.day, -i), v = null;
    (d.recent || []).forEach(function (f) {
      if (f.report === reportId && f.day === day) {
        /* a yes/no answer counts as 1 or 0 — read as a number it was always 0 */
        var raw = (f.fields || {})[field];
        v = blank_(raw) ? 'not answered'
          : /^(yes|no)$/i.test(String(raw)) ? (yes_(raw) ? 1 : 0) : n_(raw);
      }
    });
    if (v === null && rep && !dueOn_({ reports: [rep] }, day).length) v = 'not due';
    else if (v === null && i > 0 && (!kept[day] || beforeReadStart_(d, day))) v = 'not tracked';
    out.push(v);
  }
  return out;
}
/* A reading never reaches back past a start it has passed — LEDGER_START, or
   any of the moves in STARTS_ (the restart of 3 Oct). The days before were
   cancelled, so a miss on one of them is not "the sixth day running" — which
   is what the first reading after the restart said of Selam. When the start
   moved on to Tue 6 Oct, Monday became a day before it, and its reading said
   everyone "missed five straight days from 29 Sep": it had passed the
   restart, not the start. A reading of a day before every start (the
   practice days of September) still sees its week as it was. */
function beforeReadStart_(d, day) {
  var cut = '';
  STARTS_.map(function (s) { return s.day; }).concat([prop_('LEDGER_START', '')]).forEach(function (m) {
    if (m && m <= d.day && m > cut) cut = m;
  });
  return !!cut && day < cut;
}
function isNum_(x) { return typeof x === 'number'; }
function avgKnown_(xs) {
  var k = xs.filter(isNum_);
  if (!k.length) return null;
  return Math.round(k.reduce(function (a, x) { return a + x; }, 0) / k.length * 10) / 10;
}
/* today against the days before it, so the model is handed the comparison
   rather than asked to make it */
function trend_(xs) {
  var prior = xs.slice(0, 6), today = xs[6], avg = avgKnown_(prior);
  return {
    last_7_days: xs,
    days_reported_before_today: prior.filter(isNum_).length,
    average_before_today: avg,
    today_vs_average_pct: (isNum_(today) && avg) ? Math.round((today - avg) / avg * 1000) / 10 : null
  };
}

/* Money in since Monday, from the daily reports themselves. The first live
   run added the week up in the model's head — correctly, that time. */
/* What came in on one of Ephrata's days: her payments (collected_today, as
   fixed where she fixed it — Money.js) and the advances taken at that day's
   signings (contracts_list), a job she listed as a payment too counted once.
   Until 23 Oct 2026 a week counted the payments alone: since 9 Oct a new
   contract's advance is filed only in the contracts list, so it was in no
   weekly figure (the week of 19 Oct showed 988,261; 1,195,884 had come in,
   KK-216's 207,623 advance left out). Null when the day says neither. */
function ephMoneyIn_(v) {
  if (!v) return null;
  var c = a_(v, 'collected_today'), adv = signAdvance_(v);
  return c === null && adv === null ? null : (c || 0) + (adv || 0);
}
function signAdvance_(v) {
  var rows = Array.isArray(v.contracts_list) ? v.contracts_list : null;
  if (!rows || !rows.length) return a_(v, 'advance');
  var key = function (s) {
    var c = moneyCode_(s);
    return /^\d{1,3}$/.test(c) ? 'KK' + Number(c) : c;
  };
  var paid = {};
  (Array.isArray(v.collected_list) ? v.collected_list : []).forEach(function (r) {
    var k = r && key(r.lc);
    if (k) paid[k] = true;
  });
  var sum = 0;
  rows.forEach(function (r) {
    var a = r ? a_(r, 'adv') : null;
    if (!a || a <= 0) return;
    if ((r.code && paid[key(r.code)]) || (r.lc && paid[key(r.lc)])) return;
    sum += a;
  });
  return sum;
}

/* `field` a question's id, or a function of the day's answers (ephMoneyIn_) */
function sinceMonday_(d, reportId, field) {
  var dow = dow_(d.day);
  var monday = addDays_(d.day, -(dow === 0 ? 6 : dow - 1));
  var by = {}, blankDays = {};
  (d.recent || []).forEach(function (f) {
    if (f.report !== reportId || f.day < monday || f.day > d.day) return;
    var x = typeof field === 'function' ? field(f.fields) : a_(f.fields, field);
    /* a day filed with this question blank adds nothing and is said, rather
       than counted as a day on which nothing came in */
    if (x === null) { blankDays[f.day] = true; delete by[f.day]; }
    else { by[f.day] = x; delete blankDays[f.day]; }
  });
  var days = Object.keys(by);
  return { since: monday, days_reported: days.length,
           days_filed_with_this_left_blank: Object.keys(blankDays).length,
           total: days.reduce(function (a, k) { return a + by[k]; }, 0) };
}

/* How many days until the bank falls below the reserve at this week's rate —
   worked out here, only when there are enough days to mean anything, and
   otherwise said to be unknown rather than guessed at. */
function daysToFloor_(xs, floor) {
  var pts = [];
  xs.forEach(function (x, i) { if (isNum_(x)) pts.push({ i: i, v: x }); });
  if (pts.length < 3) return { days: null, why: 'fewer than three days reported this week' };
  var first = pts[0], last = pts[pts.length - 1];
  if (last.v < floor) return { days: 0, why: 'already below' };
  var perDay = (first.v - last.v) / (last.i - first.i);
  if (perDay <= 0) return { days: null, why: 'not falling this week' };
  return { days: Math.floor((last.v - floor) / perDay),
           why: 'falling about ' + Math.round(perDay).toLocaleString('en-US') +
                ' Birr a calendar day over ' + pts.length + ' reported days' };
}

/* Who has missed or been late with the same report more than once in the
   week, from the ledger itself. A first miss is a bad day; the penalties
   agent was asked to spot a third one and, until now, was only ever shown
   one day. */
function repeats_(d) {
  var tally = {}, from = addDays_(d.day, -6);
  /* the ledger reads a day further back than a week, for "second Friday
     running"; a week here is today and the six days before it */
  var days = (d.before || []).filter(function (doc) { return doc.day >= from; }).map(function (doc) {
    return { day: doc.day, lines: (doc.lines || []).filter(function (l) {
      /* a sister company's people are not Klever's (gather_, 17 Oct 2026) */
      if (d.coOf && d.coOf[l.person]) return false;
      /* a weekly line sits in its week's Sunday; it was due on its own day */
      return !beforeReadStart_(d, l.dueDay || doc.day);
    }).map(function (l) {
      return { person: l.name || l.person, report: l.reportName || l.report, status: l.status };
    }) };
  });
  days.push({ day: d.day, lines: d.ledger });
  days.forEach(function (doc) {
    doc.lines.forEach(function (l) {
      if (l.status !== 'MISSING' && l.status !== 'LATE') return;
      var k = l.person + '|' + l.report;
      var t = tally[k] || (tally[k] = { person: l.person, report: l.report, missing: 0, late: 0, days: [] });
      if (l.status === 'MISSING') t.missing++; else t.late++;
      t.days.push(doc.day);
    });
  });
  return Object.keys(tally).map(function (k) { return tally[k]; })
    .filter(function (t) { return t.missing + t.late >= 2; })
    .sort(function (a, b) { return (b.missing + b.late) - (a.missing + a.late); });
}


/* ------------------------------------------------------------------ *
 *  What the Chairman has not decided                                  *
 * ------------------------------------------------------------------ */

/* From the control sheet of 17 September 2026, plus the two the letters
   themselves leave open. These are not abstract: each one has days on which
   it costs money or leaves somebody unprotected, and until now nothing
   connected the decision to the day.

   `bites` runs on today's figures and returns what it cost today, or null if
   today was not one of those days. It is code, not a model — whether a thing
   happened is a fact, and only what to do about it is a judgment. */

/* someone who joins later (`from` on their entry in forms.js) is not missing
   before their first day */
function startsAfter_(d, id) {
  var from = null;
  ((d.schedule && d.schedule.people) || []).forEach(function (p) { if (p.id === id) from = p.from || null; });
  return !!(from && d.day < from);
}

/* Decided, and so never to be raised as open again. */
var SETTLED = [
  { id:'assembler-rate', what:'The assembler pay rate', on:'2026-10-06',
    answer:'600 Birr per m² installed and accepted, piece rate, no base salary (the Chairman, '+
           '6 Oct 2026: "600 per m2 keep it"). Clause 4’s monthly table of 9,000–11,000 was '+
           'replaced by what 600 pays: 93,600 at 6 m² a day, 124,800 at 8, 156,000 at 10, over '+
           '26 days, plus bonuses. The assembler terms, handbook and bound files can be printed; '+
           'assembler fines and bonuses still count for nothing until the terms are signed '+
           '(ASSEMBLER_TERMS_SIGNED).' }
];

var DECISIONS = [

{ id:'alemaya-penalty', what:'What Alemaya owes for a missing store report',
  yours:true,
  detail:'Every other daily reporter has a late and a missing figure in their letter. The storekeeper’s '+
         'letter (Yordanos’s, the last one signed) has neither, and Alemaya, storekeeper from 16 Oct 2026, has no '+
         'terms letter yet, so the ledger lists the storekeeper and charges nothing.',
  blocks:'The penalty ledger, every day the storekeeper is late or absent',
  bites: function (d) {
    var hit = null;
    d.ledger.forEach(function (l) {
      if (String(l.person).indexOf('Alemaya') === 0 &&
          (l.status === 'LATE' || l.status === 'MISSING')) hit = l.status;
    });
    if (!hit) return null;
    /* before LEDGER_START nobody pays, so "everyone else paid" is not true
       then — decided by the day, not by whether anyone else happened to be
       charged today (on a day he is the only one missing, nobody is) */
    var start = prop_('LEDGER_START', '');
    var charging = !start || d.day >= start;
    return 'Alemaya was ' + hit + ' today and was charged nothing: there is no terms letter for Alemaya yet, '+
           'and the storekeeper’s letter sets no figure. ' + (charging ? 'Anyone else late or missing with a daily report is charged.'
                                  : 'Nobody is charged yet — charging starts ' + start +
                                    '. From then everyone else in the same position pays and the storekeeper still would not.');
  } },

{ id:'rework-band', what:'The 2–5% rework dead band',
  detail:'Wude earns a bonus below 2% and is fined above 5%. Between the two, nothing in her '+
         'letter reacts at all.',
  blocks:'Wude’s letter, clause 5',
  bites: function (d) {
    var w = vals_(d.filed, 'wude-daily');
    if (!got_(d.filed, 'wude-daily')) return null;
    var r = n_(w.r_rate);
    return (r > 2 && r < 5)
      ? 'Rework was ' + r + '% today — inside the band where nothing happens. A third of the '+
        'range her letter covers has no consequence either way.'
      : null;
  } },

{ id:'protection-clause', what:'The protection clause',
  detail:'Four documents grant the right to refuse unsafe or defective work and then penalise '+
         'the refusal. The assembler contract is sharpest: clause 2 grants three refusal '+
         'rights, clause 5 makes refusing an instruction grounds for immediate removal. '+
         'Wude’s letter holds the only protection clause in the company.',
  blocks:'Assembler contract, handbook, production worker letter, cleaner letter, Ashenafi',
  bites: function (d) {
    var w = vals_(d.filed, 'wude-daily');
    var e = vals_(d.filed, 'elyas-daily');
    var why = [];
    if (yes_(w.pr_any)) why.push('someone pressured Wude to pass a defect today');
    if (yes_(e.q_rework)) why.push('work was refused and reworked at site');
    return why.length
      ? why.join('; ') + '. Wude is covered. Nobody else who did the same thing would be.'
      : null;
  } },

{ id:'assembler-timing', what:'Assembler daily update — 5:00 or 6:00 PM',
  detail:'Assemblers post at 6:00 PM. Elyas files his site report at 5:30, so he reports on a '+
         'day before his own team reports it to him. Moving it to 5:00 matches Ashenafi’s, '+
         'which is the one chain in the structure that runs the right way round.',
  blocks:'Assembler order, handbook, training, contract',
  bites: function (d) {
    var e = vals_(d.filed, 'elyas-daily');
    if (!got_(d.filed, 'elyas-daily')) return null;
    return (n_(e.a_late) > 0 || n_(e.a_early) > 0 || n_(e.a_behave) > 0)
      ? 'Elyas reported assembler problems today in a report filed half an hour before the '+
        'assemblers themselves report. He is describing a day he has not yet been told about.'
      : null;
  } },

{ id:'which-document-wins', what:'Which document wins when two disagree',
  detail:'One sentence — that signing a policy or an order amends the signer’s terms letter to '+
         'the extent of any conflict — closes eleven findings across the Rovestone policy, the '+
         'master file and the assembler order.',
  blocks:'Rovestone clause 13, master file, assembler order',
  bites: function (d) {
    var c = contradictions_(d);
    if (!c.length) return null;
    return c.length + ' pair' + (c.length > 1 ? 's' : '') + ' of reports disagreed today (' +
           c[0].about + ': ' + c[0].first + ' against ' + c[0].second + '). When two people '+
           'disagree there is at least a conversation. When two documents disagree there is '+
           'still no rule for which one governs.';
  } },

{ id:'ephrata-three', what:'Ephrata — three questions still open',
  yours:true,
  detail:'Three questions. (a) The commission floor: HER SIGNED LETTER, as amended on '+
         '17 September, pays 0.50/1.0/1.5% from a floor of THREE million. The master file, which '+
         'nobody has signed, pays 1.0/1.5/2.0% from TWO million. The letter is the document she '+
         'signed; the master file is the one that disagrees with it. (b) Is her collection '+
         'penalty 2,000 Birr or 25,000? (c) Does she run Operations and Finance, which the '+
         'organizational chart shows and her own letter forbids in as many words?',
  blocks:'Master file sections 2, 8 and 16 against her letter clauses 2, 3 and 5',
  bites: function (d) {
    var e = vals_(d.filed, 'ephrata-daily');
    if (!got_(d.filed, 'ephrata-daily')) return null;
    var wk = n_(e.week_total);
    return wk ? 'Her week stands at ' + fmt_(wk) + ' Birr. Which floor applies to it — two '+
                'million or three — is still unsettled, and the two answers pay her differently.'
              : null;
  } },

{ id:'no-letter', what:'Three people still have no letter',
  detail:'Alex, Seble Mulugeta and Kidan. Alex has no full name either, and neither do Kidan, '+
         'Kalkidan or Frewoyni, so four signature lines across the set carry short names. Alex '+
         'is named in two letters, co-signs delivery orders and has a signature line in the '+
         'Rovestone policy.',
  blocks:'Master file section 17 still records Alex as issued',
  bites: function () { return null; } },

{ id:'rovestone', what:'Rovestone, before anyone signs it',
  detail:'The 50% advance contradicts Mahelet’s and Selam’s letters, which both forbid '+
         'starting production before final payment. Only Amaha’s letter mentions Rovestone at '+
         'all, so the policy binds him and nobody else. And the authorization log has no column '+
         'for the Chairman’s approval, which is the policy’s central rule.',
  blocks:'Rovestone policy clauses 5, 6 and 13',
  bites: function (d) {
    var a = vals_(d.filed, 'amaha-daily');
    var r = n_(a.p_rove);
    return r > 0 ? fmt_(r) + ' m² of Rovestone work was produced today under a policy nobody '+
                   'has signed and which binds only Amaha.' : null;
  } },

{ id:'payroll-headcount', what:'Payroll headcount in the master file',
  detail:'It pays three salespeople and six designers. There are two salespeople, and six '+
         'designers since Ermiyas joined on 6 October 2026 (he has no terms letter yet). It '+
         'also prints Amaha’s base as 35,008 Birr where his letter says 35,000.',
  blocks:'Master file section 16 — it pays a salesperson who does not exist',
  bites: function () { return null; } }
];

/* Two people describing the same day and giving different numbers. Only pairs
   where both reports were actually filed count — an absent figure is a gap and
   not a disagreement, which is the distinction the first version of the
   contradictions agent got wrong. A difference under a tenth is rounding. */
function contradictions_(d) {
  var out = [];
  function cmp(label, aRid, aF, bRid, bF) {
    var a = nOrNull_(d.filed, aRid, aF), b = nOrNull_(d.filed, bRid, bF);
    if (a === null || b === null) return;
    if (a === 0 && b === 0) return;
    var gap = Math.abs(a - b), scale = Math.max(Math.abs(a), Math.abs(b));
    if (scale && gap / scale > 0.1) out.push({ about: label, first: a, second: b });
  }
  cmp('defects — Amaha against Wude', 'amaha-daily','qc_defects', 'wude-daily','d_total');
  cmp('waste % — Amaha against Mahelet', 'amaha-daily','w_pct', 'liu-daily','waste');
  /* jobs against jobs: Elyas's m² against Mahelet's count of jobs (6 against
     1) was reported as a disagreement */
  return out;
}

/* which of them cost something today */
function decisionsBiting_(d) {
  var out = [];
  DECISIONS.forEach(function (dec) {
    var why = null;
    try { why = dec.bites(d); } catch (e) { why = null; }
    out.push({ id:dec.id, what:dec.what, detail:dec.detail, blocks:dec.blocks,
               yours: !!dec.yours, cost_today: why });
  });
  return out;
}

/* ------------------------------------------------------------------ *
 *  The agents                                                         *
 * ------------------------------------------------------------------ */

var AGENTS = [

{ id:'attendance', en:'Who was absent today', am:'ዛሬ ማን እንደቀረ',
  said:['amaha-daily', 'elyas-daily', 'liu-daily'],
  facts: function (d) {
    var amaha = vals_(d.filed, 'amaha-daily');
    var elyas = vals_(d.filed, 'elyas-daily');
    var assigned = a_(amaha, 'mp_assigned'), present = a_(amaha, 'mp_present');
    return {
      factory_assigned: assigned,
      factory_present: present,
      factory_absent: a_(amaha, 'mp_absent'),
      factory_late: a_(amaha, 'mp_late'),
      factory_attendance_pct: pctOf_(present, assigned),
      factory_behaviour_issues: a_(amaha, 'mp_behave'),
      /* the office staff's check-in at the door (Attend.js) */
      office_checkins: (function () { try { return attendFacts_(d.day).today; } catch (e) { return null; } })(),
      /* everyone at the factory, by face at the gate's tablet (Gate.js) —
         set beside Amaha's own counts above */
      factory_gate_checkins: (function () { try { var g = factoryGateFacts_(d.day); return g.today || g.note; } catch (e) { return null; } })(),
      site_assemblers_present: a_(elyas, 'a_present'),
      site_assemblers_late: a_(elyas, 'a_late'),
      site_left_early: a_(elyas, 'a_early'),
      site_behaviour_issues: a_(elyas, 'a_behave'),
      site_issues_reported_to_mahelet: ay_(elyas, 'a_reported'),
      production_target_m2_per_day: 40,
      m2_produced: a_(amaha, 'p_total'),
      /* without these it will blame the shortfall on whoever was absent, which
         is the first thing it sees and often not the reason */
      hours_lost_to_something_else: a_(amaha, 'w_lost'),
      what_else_held_the_day_up: amaha.w_block || '',
      stopped_for_missing_board: ay_(amaha, 'b_short'),
      factory_absent_last_7_days: series_(d, 'amaha-daily', 'mp_absent'),
      site_assemblers_late_last_7_days: series_(d, 'elyas-daily', 'a_late')
    };
  },
  ask:'Who is missing, and how much of the day it actually explains. The attendance bonus '+
      'needs 95%. Be careful here: if hours were also lost to a stoppage, absence is only '+
      'part of the shortfall and you must say so rather than attributing all of it to the '+
      'people who were away. If lateness or absence is concentrated rather than spread, '+
      'say so.' },

{ id:'production', en:'Production', am:'ምርት',
  said:['amaha-daily', 'liu-daily', 'amaha-weekly', 'liu-weekly', 'liu-plan', 'amaha-monthly'],
  facts: function (d) {
    var amaha = vals_(d.filed, 'amaha-daily');
    var stage = rows_(amaha.w_stage);
    return {
      m2_produced: a_(amaha, 'p_total'),
      m2_target: 40,
      m2_external: a_(amaha, 'p_ext'),
      m2_rovestone: a_(amaha, 'p_rove'),
      waste_pct: a_(amaha, 'w_pct'),
      waste_limit_pct: 20,
      material_over_bom_pct: a_(amaha, 'w_var'),
      sheets_used: a_(amaha, 'b_sheets'),
      m2_per_sheet: a_(amaha, 'b_yield'),
      m2_per_sheet_target: 2.4,          /* the form's b_yield target since 9 Oct 2026 */
      edge_banding_m: a_(amaha, 'b_edge'),
      edge_reruns: a_(amaha, 'b_redo'),
      stopped_for_missing_board: ay_(amaha, 'b_short'),
      which_board: amaha.b_shortw || '',
      stage_holding_us_up: amaha.w_block || '',
      hours_lost: a_(amaha, 'w_lost'),
      wip_by_stage: stage,
      machines_all_reported_in_30min: ay_(amaha, 'm_reported'),
      m2_this_week: trend_(series_(d, 'amaha-daily', 'p_total')),
      waste_pct_this_week: trend_(series_(d, 'amaha-daily', 'w_pct')),
      hours_lost_last_7_days: series_(d, 'amaha-daily', 'w_lost')
    };
  },
  ask:'Did the factory make its 40 m², and if not, what actually stopped it. '+
      'Yield below 2.4 m² a sheet means the cutting plan is wasting board — say so if it is. '+
      'If one stage is holding work up, name it and say whether the queue behind it is growing. '+
      'If today is more than 15% below the average of the days before it, say so first — '+
      'that is the drop the Chairman wants to hear about the same day.' },

/* THE DAILY COO / PLANT MANAGER (8 Oct 2026). The production analyst reads
   Amaha's day, and quality, store and purchasing read theirs; nobody ran the
   plant as one. This does, each morning: yesterday against Mahelet's plan
   and 40 m², the week against 240 m², whether today's plan can be made with
   the machines, materials and people there are, jobs late or due today and
   tomorrow, and what each person on the factory side does today. Every
   figure and action is worked out in code (plantManager_ in Plant.js); the
   morning's AI task list (Team.js) reads this finding. */
{ id:'plantmanager', en:'Daily COO / Plant Manager', am:'የዕለቱ የፋብሪካ ሥራ አስኪያጅ (COO)', words: 180,
  said:['amaha-daily', 'liu-daily', 'wude-daily', 'alemaya-daily', 'getachew-daily', 'elyas-daily'],
  facts: function (d) { return plantManager_(d); },
  ask:'You run the plant this morning. First yesterday: made against the plan and the 40 m², the OEE '+
      'where it is given (say it is approximate), and the one thing that cost the most. Then the week: on pace for 240 m² or not, and what each remaining '+
      'working day now needs. Then today: the plan (m² and jobs) and whether it can be made — name the '+
      'machine, material or people that stand in the way. Then jobs late against Mahelet’s plan or due '+
      'today and the next working day, by code. If anything was produced without the four confirmations, '+
      'say it first. End with TODAY, one line per person: their actions in today_actions, in that order, '+
      'and only those. If a person has none, leave them out.' },

/* THREE MORE MORNING AGENTS (8 Oct 2026), figures in Daily3.js. */
{ id:'gate', en:'Workflow gate', am:'የሥራ ሂደት በር', words: 150,
  facts: function (d) { return gateFacts_(d); },
  ask:'You guard the job journey’s gates this morning. Say which gates are broken today, by gate, with the job code, '+
      'customer and whose move it is, worst first: production before the final payment and delivery without '+
      'clearance are the most serious. End with TODAY, one line per person: their actions in today_actions, and only '+
      'those. If no gate is broken, say so in one line.' },
{ id:'reconcile', en:'Reconciliation', am:'ማስታረቅ', words: 150,
  said:['betty-daily', 'getachew-daily', 'ephrata-daily', 'alemaya-daily'],
  facts: function (d) { return reconcileFacts_(d); },
  ask:'You reconcile yesterday’s figures. Say which checks did not agree, with both figures and the difference as '+
      'given, largest first; cheques with no matching approval; cheques beyond the ZamZam transfer. Say which reports '+
      'were missing so their checks could not be made. End with TODAY, one line per person, from today_actions only. '+
      'If everything agreed, say so in one line.' },
{ id:'anomaly', en:'Attendance anomaly', am:'የተገኝነት ያልተለመደ ሁኔታ',
  facts: function (d) { return anomalyFacts_(d); },
  ask:'You watch attendance for patterns. Name each worker with a pattern and what it is, as given — absent beside '+
      'the Sunday again and again, absent days running, often late. Say if yesterday had far more absences than '+
      'usual. Patterns are things to ask about, not to punish: say so. If there is no pattern, say so in one line.' },
/* ROUTE OPTIMIZATION (8 Oct 2026, agent 29), figures in Route.js: the next
   working day's truck and visits, in the shortest order. */
{ id:'route', en:'Route optimization', am:'የጉዞ መስመር', words: 150,
  said:['elyas-daily', 'ephrata-daily'],
  facts: function (d) { return routeFacts_(d); },
  ask:'You plan today’s trips. First Alex’s truck: the stops in best_order, with the job code, the area, the crew and m², '+
      'the km and minutes of each leg as given, and the total; if it is not the same as Elyas’s order, say how many km '+
      'it saves. Then each person’s pre-measurement visits, in order, and any visit that cannot be reached in time. '+
      'Name visits close to a delivery that could go with the truck, sites not placed, and sites not confirmed ready. '+
      'Say once that distances and times are estimates. End with TODAY, one line per person, from today_actions only. '+
      'Call people by their names, never he or she. If neither plan was filed, say so in one line.' },
{ id:'quality', en:'Quality', am:'ጥራት',
  said:['wude-daily', 'wude-weekly', 'wude-monthly'],
  facts: function (d) {
    var wude = vals_(d.filed, 'wude-daily');
    return {
      inspected: a_(wude, 'i_total'), passed: a_(wude, 'i_pass'), failed: a_(wude, 'i_fail'),
      pass_rate_pct: a_(wude, 'i_rate'), pass_rate_bonus_at: 98,
      defects_found: a_(wude, 'd_total'),
      defects_released_to_finished_goods: a_(wude, 'd_released'),
      rework_rate_pct: a_(wude, 'r_rate'),
      rework_bonus_below_pct: 2, rework_penalty_above_pct: 5,
      defects_by_stage: rows_(wude.c_stage),
      worst_stage: wude.c_worst || '',
      same_stage_as_yesterday: ay_(wude, 'c_repeat'),
      amaha_told_the_cause: ay_(wude, 'c_told'),
      suppliers_fault_defects: a_(wude, 'c_sup'),
      pressured_to_pass: ay_(wude, 'pr_any'),
      pass_rate_this_week: trend_(series_(d, 'wude-daily', 'i_rate')),
      rework_pct_this_week: trend_(series_(d, 'wude-daily', 'r_rate')),
      defects_released_last_7_days: series_(d, 'wude-daily', 'd_released')
    };
  },
  ask:'Where are the defects actually coming from, and is it the same place as yesterday. '+
      'Note that rework between 2% and 5% earns no bonus and carries no penalty — if today '+
      'sits in that band, say it plainly, because nothing in the letters reacts to it. '+
      'If anyone pressured Wude to pass a defect, that is the headline.' },

{ id:'store', en:'Store and stock', am:'መጋዘንና ዕቃ',
  said:['alemaya-daily', 'alemaya-weekly'],
  facts: function (d) {
    var yord = vals_(d.filed, 'alemaya-daily');
    return {
      stock_and_days_of_cover: rows_(yord.k_stock),
      anything_at_5_days_or_less: ay_(yord, 'k_low'),
      which_and_told_getachew: yord.k_which || '',
      shortages_flagged: a_(yord, 'sh_flagged'),
      production_stopped_by_shortage: ay_(yord, 'sh_stopped'),
      which_materials: yord.sh_what || '',
      discrepancies: a_(yord, 'st_disc'),
      offcut_m2_returned: a_(yord, 'k_offin'),
      offcut_m2_reissued: a_(yord, 'k_offout'),
      consumables_month_to_date: a_(yord, 'con_mtd'),
      consumables_budget: 30000,
      theft_or_unauthorized_removal: ay_(yord, 'sec_theft'),
      shortages_flagged_last_7_days: series_(d, 'alemaya-daily', 'sh_flagged'),
      production_stops_last_7_days: series_(d, 'alemaya-daily', 'sh_stopped')
    };
  },
  ask:'What is about to run out, and will it stop production before it is replaced. '+
      'Days of cover is the number that matters — anything at five days or less should '+
      'already be with Getachew. If offcuts are coming back but not going out again, the '+
      'factory is paying for board it already owns.' },

{ id:'purchasing', en:'Purchasing and prices', am:'ግዥና ዋጋ',
  said:['getachew-daily', 'getachew-weekly'],
  facts: function (d) {
    var purch = vals_(d.filed, 'getachew-daily');
    return {
      prices_paid_today: rows_(purch.p_rows),
      materials_up_more_than_10pct: a_(purch, 'p_up'),
      ephrata_and_betty_told: ay_(purch, 'p_told'),
      substitution_made: ay_(purch, 'p_sub'),
      wude_approved_substitute: ay_(purch, 'p_subok'),
      requests_with_3_or_more_quotes: pair_(purch, 'pr_quotes'),
      requests_prepared: a_(purch, 'pr_prep'),
      supplier_delays: a_(purch, 'sup_delay'),
      supplier_quality_issues: a_(purch, 'sup_quality'),
      cheque_value: a_(purch, 'chq_value'),
      /* each order today: did the supplier get a cheque, or is it on credit */
      orders_today_and_how_paid: rows_(purch.ord_list).map(function (r) {
        return { supplier: r.sup || '', job: r.code || '', material: r.item || '', amount: n_(r.amount) || null,
                 how_paid: r.paid === 'cheque' ? 'cheque given' + (r.chq ? ' (no. ' + r.chq + ')' : '')
                         : r.paid === 'credit' ? 'on credit, no cheque yet' + (r.due ? ' — to pay by ' + r.due : '')
                         : 'not said' };
      }),
      /* worked out from his credit list since 23 Oct 2026 — each credit not
         yet paid is a row he answers once its pay-by day has come (cr_back) */
      credit_owed_to_suppliers_now: a_(purch, 'cr_owed'),
      credit_paid_back_today: a_(purch, 'cr_paid'),
      credit_past_its_date: a_(purch, 'cr_overdue'),
      credit_list_today: rows_(purch.cr_back).map(function (r) {
        return { credit: r.what || '', owed_birr: n_(r.owed) || null, pay_by: r.payby || '',
                 answer: r.now === 'paid' ? 'paid in full' : r.now === 'part' ? 'part paid' : r.now === 'not' ? 'not paid yet'
                       : 'not asked yet (not due)', cheque: r.chq || '', paid_now_birr: n_(r.amt) || null,
                 new_date_to_pay: r.due || '', why_not_paid: r.why || '' };
      }),
      credit_past_its_date_list: rows_(purch.cr_overdue_list).concat(rows_(purch.cr_back).filter(function (r) {
        var by = (r.now === 'not' || r.now === 'part') && r.due ? r.due : r.payby;
        return r.now !== 'paid' && by && by < d.day;
      }).map(function (r) { return { sup: r.sup || '', amount: n_(r.owed) || null, due: r.payby || '', why: r.why || '' }; })),
      credit_owed_last_7_days: series_(d, 'getachew-daily', 'cr_owed'),
      margin_floor_birr_per_m2: 6000,
      materials_up_10pct_last_7_days: series_(d, 'getachew-daily', 'p_up'),
      supplier_delays_last_7_days: series_(d, 'getachew-daily', 'sup_delay')
    };
  },
  ask:'Is anything we buy getting more expensive in a way that will eat the 6,000 Birr/m² '+
      'floor. A rise has to reach Ephrata before the next quote goes out, not after. '+
      'If a cheaper material was substituted without Wude approving it first, say so — '+
      'that is how a saving becomes a warranty claim. Say which suppliers were given a cheque '+
      'today and which are on credit with no cheque yet, how much Klever owes suppliers, and '+
      'anything past the date promised — a supplier owed too long stops delivering.' },

{ id:'finance', en:'Finance', am:'ፋይናንስ',
  said:['betty-daily', 'betty-forecast', 'betty-weekly', 'betty-cashflow', 'betty-joblist'],
  facts: function (d) {
    var fin = vals_(d.filed, 'betty-daily');
    return {
      /* a yes/no: read as a number it was 0 whatever she answered */
      cash_in: a_(fin, 'cash_in'), all_cash_banked_today: ay_(fin, 'cash_banked'), cash_in_hand: a_(fin, 'cash_hand'),
      /* the bank is the owner's, sent on WhatsApp — not Selam's (16 Oct 2026,
         Bank.js); her report is every transaction in and out */
      bank: bankFacts_(d),
      money_in_today: a_(fin, 'money_in'), money_out_today: a_(fin, 'money_out'),
      discrepancy: ay_(fin, 'discrepancy'),
      payments_approved: a_(fin, 'pay_approved'), payment_value: a_(fin, 'pay_value'),
      /* a count, not a yes/no — "1" was read as "no Kidan approval", and the
         reader called her own words "Kidan approved" a contradiction */
      payments_over_50k_sent_to_kidan: a_(fin, 'pay_kidan'),
      zamzam_transferred: a_(fin, 'zz_transfer'), zamzam_confirmed: ay_(fin, 'zz_confirmed'),
      zamzam_discrepancy: a_(fin, 'zz_disc'),
      advance_received: a_(fin, 'adv_in'), final_received: a_(fin, 'final_in'),
      board_mismatch: a_(fin, 'board_mismatch'),
      documents_missing: a_(fin, 'doc_missing'),
      bank_total_this_week: trend_(series_(d, BANK_REPORT_, 'bank_total')),
      days_until_below_6m_at_this_rate: daysToFloor_(series_(d, BANK_REPORT_, 'bank_total'), 6000000),
      /* the bank loans (Loans.js): a payment due this week, and one past its date not shown paid */
      bank_loans: (function () {
        var lf = null;
        try { lf = loansFacts_(d.provisional ? d.day : addDays_(d.day, 1)); } catch (e) { lf = null; }
        return lf ? { due_within_7_days: lf.due_within_7_days, due_within_7_days_birr: lf.due_within_7_days_birr,
                      past_their_date_not_shown_paid: lf.past_their_date_not_shown_paid } : null;
      })()
    };
  },
  ask:'Is the money where it should be. The reserve floor is 6,000,000 Birr and falling '+
      'below it has to be reported the same day. A discrepancy, an unconfirmed ZamZam '+
      'transfer, or a payment over 50,000 without Kidan is a same-day problem, not a '+
      'month-end one. If days_until_below_6m_at_this_rate gives a number, say it — that is '+
      'the warning Selam’s letter fines for not giving. If it gives none, do not '+
      'estimate one. The bank balance is the owner’s, sent on WhatsApp (bank), not Selam’s; '+
      'her report is every transaction in and out. If bank.last_balance_given is below the reserve, '+
      'say so with its day even when today’s balance is missing — the last thing known is that the '+
      'floor was broken. If bank.check_against_selams_transactions does not match, lead with it: '+
      'the balance before, plus what she says came in, less what went out, is not the balance '+
      'given — name the difference in Birr; money her list does not show is for her to explain. '+
      'If bank_loans has a payment due within 7 days, say it with its Birr and day and whether the '+
      'bank covers it and stays above the floor; a past payment not shown paid is for Selam to confirm '+
      'with the bank — never say it was paid or missed.' },

/* THE DAILY GROUP CFO (8 Oct 2026). The finance analyst reads Selam's day
   and the Sunday CFO the week's spending; nobody watched the group's cash
   each morning. This does: Klever's four banks against the 6,000,000 floor
   and how long the headroom lasts, Selam's 7-day forecast and its lowest
   point, money due in (Ephrata's expected collections, final payments owed
   on jobs) and out (supplier credit by its pay-by date), the same-day
   controls broken, the three sister companies' money in and out — and what
   Selam, Kidan, Getachew and Ephrata each do today. Figures and actions in
   code (groupCfo_ in GroupCfo.js); Team.js reads this finding. */
{ id:'groupcfo', en:'Daily Group CFO', am:'የዕለቱ የቡድኑ የገንዘብ አማካሪ (CFO)', words: 180,
  said:['betty-daily', 'betty-forecast', 'getachew-daily', 'frewoyni-daily', 'meri-daily', 'lemikura-daily'],
  facts: function (d) { return groupCfo_(d); },
  ask:'You are the group’s CFO this morning. Lead with any same-day control broken — a payment over '+
      '50,000 without Kidan above all — and whether Klever is below the 6,000,000 floor. Then the cash: '+
      'the bank against the floor, how many days the headroom lasts at this rate if a number is given, '+
      'and the lowest point and first day below the floor in Selam’s forecast. Then what is due in '+
      '(final payments owed, what Ephrata expects) against what is due out (supplier credit past its '+
      'date and due within 7 days, and the bank loan payments in going_out.bank_loans: one due within '+
      '7 days, whether the bank can pay it and stay above the floor, and any past payment the bank paper '+
      'does not show paid — never say it was paid or missed). Then the three sister companies in one line each, and any that did '+
      'not report. Never add the companies together. End with TODAY, one line per person: their actions '+
      'in today_actions, in that order, and only those.' },

{ id:'commercial', en:'Sales and commercial', am:'ሽያጭና ንግድ',
  said:['ephrata-daily', 'tsega-sales-daily', 'biruktayet-sales-daily', 'ephrata-weekly', 'ephrata-projection',
        /* her 1-week forecast, from 17 Oct 2026 */ 'ephrata-forecast'],
  facts: function (d) {
    var ephrata = vals_(d.filed, 'ephrata-daily');
    var tsega = vals_(d.filed, 'tsega-sales-daily');
    var biruk = vals_(d.filed, 'biruktayet-sales-daily');
    return {
      /* the leads are the salespeople's own, added up here: Ephrata no longer
         re-types them (the Chairman, 8 Oct 2026) */
      leads_today: salesSum_(d, 'l_total'),
      leads_by_source: { social:salesSum_(d, 'l_social'), showroom:salesSum_(d, 'l_show'),
                         referral:salesSum_(d, 'l_ref'), agent:salesSum_(d, 'l_agent'), other:salesSum_(d, 'l_other') },
      new_leads_called_within_24_hours: salesPair_(d, 'r_1hr'),
      /* pre-measurement is Ephrata's: she assigns the designers, and the
         salespeople are not asked (the Chairman, 8 Oct 2026) */
      visits_booked: a_(ephrata, 'visits_booked'), visits_done: a_(ephrata, 'visits_done'), visits_late: a_(ephrata, 'visits_late'),
      quotes_issued: a_(ephrata, 'quotes_issued'), quotes_late: a_(ephrata, 'quotes_late'),
      contracts_signed: a_(ephrata, 'contracts'), contract_value: a_(ephrata, 'contract_value'),
      collected_today: a_(ephrata, 'collected_today'),
      week_to_date: a_(ephrata, 'week_total'),
      weekly_floor: 4000000,
      commission_starts_at: 3000000,
      /* the question is how many waited over 2 hours for an answer — late,
         not still waiting; "Ephrata must answer the pending message" was
         said of one answered that morning */
      whatsapp_answered_late_over_2_hours: a_(ephrata, 'wa_unanswered'),
      complaints_in_groups: a_(ephrata, 'wa_complaints'),
      tsega_filed: !!got_(d.filed, 'tsega-sales-daily'),
      biruktayet_filed: !!got_(d.filed, 'biruktayet-sales-daily'),
      collected_last_7_days: series_(d, 'ephrata-daily', 'collected_today'),
      /* payments and the advances taken at signings (ephMoneyIn_, 23 Oct 2026) */
      advance_at_signings_today: signAdvance_(ephrata || {}),
      collected_since_monday_from_her_daily_reports: sinceMonday_(d, 'ephrata-daily', ephMoneyIn_),
      left_to_reach_the_4m_floor: Math.max(0, 4000000 -
        sinceMonday_(d, 'ephrata-daily', ephMoneyIn_).total),
      /* Monday to Saturday; the first live run said "tomorrow cannot close
         the gap" on a Thursday, with Friday and Saturday both still to come */
      /* holidays are not working days (15 Oct 2026) */
      working_days_left_this_week: (function () {
        var n = 0;
        for (var x = addDays_(d.day, 1); dow_(x) !== 0; x = addDays_(x, 1)) if (!closed_(x)) n++;
        return n;
      })(),
      leads_last_7_days: salesSeries_(d, 'l_total'),
      contracts_last_7_days: series_(d, 'ephrata-daily', 'contracts'),
      /* what she expects to collect, added up in code */
      expected_collections: expectedOf_(ephrata)
    };
  },
  ask:'Compare what she expected to collect with what actually came in: an expected '+
      'payment that keeps sliding to next week is a customer who is not paying. '+
      'Is the week going to reach the 4,000,000 Birr floor, and if not say it now rather than on '+
      'Saturday. Look at where leads came from against which ones converted — if one source '+
      'produces volume and no contracts, that is money being spent for nothing. A WhatsApp '+
      'message that waited over 2 hours is a customer kept waiting; the figure counts messages '+
      'answered late, not messages still unanswered — the written answer says whether they '+
      'have been answered since.' },

/* THE DAILY SALES DIRECTOR (8 Oct 2026). The commercial analyst reads
   Ephrata's day; nothing read the sales team as a team — each salesperson
   against their own weekly target, who did the work and who did not, the
   last four weeks of leads → visits → quotes → contracts and where the
   leads came from, and, above all, which named customers each one must act
   on today. Every figure here is worked out in code (salesDirector_ below);
   the customers to act on come from the leads register (Register.js), ranked
   in code. The morning's AI task list (Team.js) reads this finding, so what
   it names becomes a task the Chairman can send. */
{ id:'salesdirector', en:'Daily Sales Director', am:'የዕለቱ የሽያጭ ዳይሬክተር', words: 180,
  said:['ephrata-daily', 'tsega-sales-daily', 'biruktayet-sales-daily'],
  facts: function (d) { return salesDirector_(d); },
  ask:'You run the sales team this morning. First, the week: for each person, collected so far '+
      'against their target and what each remaining working day now needs — say plainly who will '+
      'miss. Then yesterday: who did the work (leads called within 24 hours, visits, quotes, '+
      'contracts) and who did not file; name any quote below the 6,000 Birr/m² floor. Then the last '+
      'four weeks: lead to contract, and whether marketing posts are bringing real leads. End with '+
      'TODAY, one line per salesperson: the customers in today_actions for them, by name, and what '+
      'to do — only those, in that order. If a salesperson has none, say so.' },

{ id:'design', en:'Design', am:'ዲዛይን',
  said:['yohannis-design-daily', 'yonas-design-daily', 'abrham-g-design-daily', 'teklweld-design-daily', 'abrham-w-design-daily',
        'ermiyas-design-daily', 'nahome-design-daily', 'tesfaye-design-daily'],
  facts: function (d) {
    var ids = ['yohannis','yonas','abrham-g','teklweld','abrham-w','ermiyas','nahome','tesfaye'];
    var out = { designers: [], filed: 0, missing: [] };
    ids.forEach(function (id) {
      var r = got_(d.filed, id + '-design-daily');
      if (r) { out.filed++; out.designers.push({ who:id, values:r.fields }); }
      else if (!startsAfter_(d, id)) out.missing.push(id);
    });
    return out;
  },
  ask:'Are designs moving or sitting. A design that stalls holds up a job that is already '+
      'paid for in part, so a stage not moving for days matters more than a slow day. '+
      'If the same customer is being redrawn again and again, name it — revisions are the '+
      'hidden cost in this trade.' },

{ id:'site', en:'Installation and site', am:'ተከላና ቦታ',
  said:['elyas-daily', 'ashenafi-daily', 'elyas-weekly'],
  facts: function (d) {
    var elyas = vals_(d.filed, 'elyas-daily');
    var ashen = vals_(d.filed, 'ashenafi-daily');
    return {
      jobs_today: a_(elyas, 'j_total'), completed: a_(elyas, 'j_done'), in_progress: a_(elyas, 'j_wip'),
      m2_installed: a_(elyas, 'j_m2'),
      site_not_ready_count: a_(elyas, 'r_notready'),
      site_did_not_match_measurement: a_(elyas, 'r_meas'),
      whose_measurement: elyas.r_whose || '',
      hours_lost_to_site: a_(elyas, 'r_lost'),
      site_conditions: rows_(elyas.r_rows),
      customer_told_same_day: ay_(elyas, 'r_told'),
      photographed_first: ay_(elyas, 'r_photo'),
      acceptances_signed: a_(elyas, 'ac_signed'),
      complaints: a_(elyas, 'ac_complaints'),
      rework_at_site: ay_(elyas, 'q_rework'),
      customer_property_damaged: ay_(elyas, 'cl_damage'),
      ashenafi_filed: !!got_(d.filed, 'ashenafi-daily'),
      m2_installed_last_7_days: series_(d, 'elyas-daily', 'j_m2'),
      hours_lost_to_site_last_7_days: series_(d, 'elyas-daily', 'r_lost')
    };
  },
  ask:'Did installation lose time to something that was not the installers’ fault. A site '+
      'that did not match our measurement is a design or survey failure and the person '+
      'whose measurement it was should be named. Separate what Elyas can fix from what is '+
      'being handed to him already broken.' },

{ id:'customer', en:'Customers', am:'ደንበኞች',
  said:['betty-pulse', 'elyas-daily', 'ephrata-daily', 'betty-weekly-cx'],
  facts: function (d) {
    var pulse = vals_(d.filed, 'betty-pulse');
    var elyas = vals_(d.filed, 'elyas-daily');
    var ephrata = vals_(d.filed, 'ephrata-daily');
    return {
      pulse: pulse,
      complaints_at_site: a_(elyas, 'ac_complaints'),
      complaints_in_whatsapp: a_(ephrata, 'wa_complaints'),
      acceptances_signed: a_(elyas, 'ac_signed'),
      customers_called_before_arrival: pair_(elyas, 'ac_called'),
      whatsapp_answered_late_over_2_hours: a_(ephrata, 'wa_unanswered'),
      pulse_filed: !!got_(d.filed, 'betty-pulse'),
      site_complaints_last_7_days: series_(d, 'elyas-daily', 'ac_complaints'),
      whatsapp_complaints_last_7_days: series_(d, 'ephrata-daily', 'wa_complaints')
    };
  },
  ask:'What are customers actually saying, and is anyone waiting for an answer. A complaint '+
      'that appears in two places is one unhappy customer, not two — say which. Silence from '+
      'a customer mid-job is not good news.' },

/* FREWOYNI'S OPERATIONS REPORT (12 Dec 2026): Rovestone's own list of
   thirteen in place of her old form. The figures here; every RBT, list and
   word of hers in her own words (`said`). A filing of the old form (its
   sites, money in and out) is still read as it was. */
{ id:'rovestone', en:'Rovestone', am:'ሮቭስቶን',
  said:['frewoyni-daily'],
  facts: function (d) {
    var f = got_(d.filed, 'frewoyni-daily');
    if (!f) return { filed_today: false, note: 'Frewoyni (Rovestone Operations Lead) did not file her daily report.' };
    var v = f.fields || {};
    var word = function (id) {
      if (blank_(v[id])) return null;
      var m = {};
      try { m = choiceLabels_(d.schedule, 'frewoyni-daily', id); } catch (e) { m = {}; }
      return m[v[id]] || String(v[id]);
    };
    var out = {
      filed_today: true,
      from: 'Frewoyni, Rovestone Operations Lead — Rovestone is the sister company under the same Chairman',
      done_today: v.w_done || '',
      going_to_the_approved_plan: word('o_plan'),
      rbts: { active: a_(v, 'n_active'), completed_today: a_(v, 'n_done'), in_production: a_(v, 'n_prod'),
              under_installation: a_(v, 'n_install'), ready_for_delivery: a_(v, 'n_ready'),
              delivered_today: a_(v, 'n_delivered'), delayed: a_(v, 'n_late'), need_urgent_follow_up: a_(v, 'n_urgent') },
      production_m2_today: { planned: a_(v, 'f_plan_m2'), actual: a_(v, 'f_m2') },
      rbts_to_complete_today: { expected: a_(v, 'f_exp'), completed: a_(v, 'f_done') },
      deliveries_today: { planned: a_(v, 'f_dlv_plan'), made: a_(v, 'f_dlv') },
      purchase_requests_waiting_for_approval: a_(v, 'm_pending'),
      what_todays_problems_did: word('c_impact'),
      actions_open: a_(v, 'a_open'), of_them_high_priority: a_(v, 'a_high'),
      new_orders_to_klever: yes_(v.k_new) ? rows_(v.k_new_list) : [],
      paid_to_klever_today: a_(v, 'm_klever'),
      decision_needed_from_management: ay_(v, 'p_chair') === null ? null : yes_(v.p_chair) ? (v.p_chair_what || 'yes') : 'no',
      klever_rules_for_rovestone: 'Rovestone pays Klever 50% before production and 50% on delivery; every ' +
        'Rovestone order needs the Chairman’s approval; Rovestone work comes after fully paid external jobs.'
    };
    /* her old form, to 11 Dec 2026 */
    if (v.w_sites || v.w_sites_back) out.sites = rvSites_(v);
    if (!blank_(v.m_in) || !blank_(v.m_out)) {
      out.money_in = a_(v, 'm_in');
      out.money_out = a_(v, 'm_out');
    }
    return out;
  },
  ask:'Read Rovestone’s day from Frewoyni’s operations report. Lead with what the Chairman must act '+
      'on: each decision, approval, budget, urgent purchase, transport or workers she asked management '+
      'for, and by when; an order sent to Klever that needs his approval or Klever’s capacity; money '+
      'paid to Klever. Then her RBTs: how many are open, delayed and in need of urgent follow-up — name '+
      'each delayed or urgent RBT with its reason, who must act and what, and any whose expected date has '+
      'passed. Then planned against done today — m², RBTs completed, deliveries — a shortfall in one '+
      'line. Then what holds the work: materials short (above all where production has stopped), designs '+
      'waiting for approval, site rework or complaints. If nothing needs him, say so in one line.' },

/* Meri Block Board and Real Estate & Construction (Lemi Kura), 6 Oct 2026:
   each reports the way Rovestone does; one agent reads both */
{ id:'sisters', en:'Meri Block Board and Real Estate', am:'መሪ ብሎክ ቦርድና ሪል እስቴት',
  facts: function (d) {
    function one(pid, co) {
      var f = got_(d.filed, pid + '-daily');
      if (!f) return { company: co, filed_today: false };
      var v = f.fields || {};
      return {
        company: co, filed_today: true,
        done_today: v.w_done || '',
        open_jobs: rows_(v.w_jobs),
        with_klever_today: yes_(v.k_new) ? rows_(v.k_new_list) : [],
        waiting_on_klever: v.k_waiting || '',
        problem_with_klever: ay_(v, 'k_quality') ? (v.k_quality_what || 'yes') : null,
        money_in: a_(v, 'm_in'),
        money_out: a_(v, 'm_out'),
        to_or_from_klever: a_(v, 'm_klever'),
        money_in_last_7_days: series_(d, pid + '-daily', 'm_in'),
        problem: v.p_problem || '',
        decision_needed_from_the_chairman: ay_(v, 'p_chair') === null ? null : yes_(v.p_chair) ? (v.p_chair_what || 'yes') : 'no',
        plan_for_tomorrow: v.t_plan || ''
      };
    }
    return {
      about: 'Two companies of the group under the same Chairman, each reporting here from 7 Oct 2026 ' +
             '(no fines; not Klever staff). Their people’s names are not on file yet.',
      meri_block_board: one('meri', 'Meri Block Board'),
      real_estate_lemi_kura: one('lemikura', 'Real Estate & Construction (Lemi Kura project)')
    };
  },
  ask:'Read each company’s day. Say what the Chairman must act on: a decision asked of him, '+
      'anything waiting on Klever or owed between a company and Klever, a problem with Klever. '+
      'A company that did not report: say so in a few words. If nothing needs him, say so in one line.' },

{ id:'compliance', en:'Who reported and who did not', am:'ማን ሪፖርት አደረገ ማን አላደረገም',
  facts: function (d) {
    var missing = [], late = [], ontime = [];
    var waiting = [], notDue = [];
    d.ledger.forEach(function (l) {
      var row = { person:l.person, report:l.report, due:l.due };
      if (l.status === 'MISSING') missing.push(row);
      else if (l.status === 'LATE') late.push(row);
      else if (l.status === 'NOT IN YET') waiting.push(row);
      /* mid-day, a report whose deadline is still to come. It was counted
         as on time: the first reading after the restart, with one report
         in of nineteen, said "almost the entire team filed on time today" */
      else if (l.status === 'NOT DUE YET') notDue.push(row);
      else ontime.push(row);
    });
    return { due_today: d.ledger.length, filed_so_far: ontime.length + late.length,
             on_time: ontime.length,
             late: late, missing: missing,
             not_due_yet: notDue,
             weekly_reports_not_in_yet: waiting.concat(d.weekWaiting || []),
             weekly_rule: 'A weekly report counts for the week it is sent in. The week closes on Sunday at ' +
                          '9 PM: sent after its deadline but before then, it is late; not in by then, it is ' +
                          'missing. (Selam’s Monday customer summary is about the week before; its week turns ' +
                          'at the start of Sunday.) So a weekly report not in yet is not missing yet — say it ' +
                          'is still to come.',
             more_than_once_this_week: repeats_(d) };
  },
  ask:'Who did not report. This is the list nobody was keeping before, so be exact and '+
      'be short: names and what is missing. If the same person is missing repeatedly that '+
      'matters more than a busy day; if almost everyone is late, the deadline is wrong, '+
      'not the people.' },

{ id:'penalties', en:'Penalty ledger', am:'የቅጣት መዝገብ',
  facts: function (d) {
    var owed = d.ledger.filter(function (l) { return l.amount > 0; });
    return {
      total_birr: d.ledger.reduce(function (a, l) { return a + l.amount; }, 0),
      charges: owed.map(function (l) {
        return { person:l.person, report:l.report, status:l.status, birr:l.amount, under:l.why };
      }),
      note_alemaya: 'Alemaya (storekeeper from 16 Oct 2026, after Yordanos left) files the daily store report but has ' +
                     'no terms letter yet, and the storekeeper’s letter sets no penalty for missing it — listed, charged nothing.',
      more_than_once_this_week: repeats_(d),
      /* everything else the letters charged and paid today — fines for what
         happened, bonuses earned, warnings — already worked out in code */
      other_fines_and_bonuses: (d.ruleLines || []).filter(function (l) {
        return l.amount > 0 || l.wouldBe > 0 || l.kind === 'consequence';
      }).map(function (l) {
        return { person: l.name, kind: l.kind, what: l.reportName, birr: l.amount,
                 held_or_not_counted_would_be: l.wouldBe || 0, why: l.why };
      })
    };
  },
  ask:'The amounts are already calculated and correct — do not restate the arithmetic and '+
      'do not recalculate it. Say only whether a pattern is forming: the same person, the '+
      'same report, the same day of the week. A first miss is a bad day; a third is a '+
      'conversation.' },

{ id:'margin', en:'Margin watch', am:'የትርፍ ክትትል',
  said:['ephrata-daily', 'amaha-daily', 'getachew-daily'],
  facts: function (d) {
    var ephrata = vals_(d.filed, 'ephrata-daily');
    var amaha = vals_(d.filed, 'amaha-daily');
    var purch = vals_(d.filed, 'getachew-daily');
    return {
      contracts_signed: a_(ephrata, 'contracts'),
      contract_value: a_(ephrata, 'contract_value'),
      /* There used to be a Birr-per-m² figure here: today's contract value
         divided by today's production. Those are different jobs — what was
         sold today is made weeks from now — so the number meant nothing and,
         below 6,000, would have raised a false alarm. No form asks the m² of
         a contract, so the price per m² of a sale cannot be worked out yet. */
      price_per_m2_of_a_sale: 'not reported — no form asks the m² of a signed contract',
      m2_produced_today: a_(amaha, 'p_total'),
      margin_floor_birr_per_m2: 6000,
      waste_pct: a_(amaha, 'w_pct'),
      material_over_bom_pct: a_(amaha, 'w_var'),
      m2_per_sheet: a_(amaha, 'b_yield'),
      materials_up_over_10pct: a_(purch, 'p_up'),
      savings_today: a_(amaha, 'sav_today'),
      m2_per_sheet_this_week: trend_(series_(d, 'amaha-daily', 'b_yield'))
    };
  },
  ask:'Is anything quietly eating the 6,000 Birr/m² floor. Board price rising, yield '+
      'falling, waste climbing and material over BOM all do the same damage from different '+
      'directions. Say which one is moving, not all four.' },

{ id:'contradictions', en:'Reports that disagree', am:'የሚጋጩ ሪፖርቶች',
  said:['amaha-daily', 'alemaya-daily', 'liu-daily', 'wude-daily', 'elyas-daily', 'ephrata-daily', 'getachew-daily'],
  facts: function (d) {
    var N = function (rid, f) { return nOrNull_(d.filed, rid, f); };
    var amaha = vals_(d.filed, 'amaha-daily');
    var yord = vals_(d.filed, 'alemaya-daily');
    /* offcuts leaving the factory are recorded per material row, not as a
       total (the rows moved from b_rows to p_mat on 9 Oct 2026, when the
       boards and the accessories became one list) */
    var sentOut = null;
    if (got_(d.filed, 'amaha-daily')) {
      sentOut = 0;
      rows_(amaha.p_mat).forEach(function (r) { sentOut += a_(r, 'off') || 0; });
    }
    return {
      note: 'null means that report was not filed, or that question was left blank — it does not mean zero',
      not_filed: notFiled_(d),
      /* the m² is Amaha's alone now (the Chairman, 8 Oct 2026): Mahelet
         is no longer asked, so there are no two figures to disagree */
      amaha_m2: N('amaha-daily','p_total'),
      amaha_defects: N('amaha-daily','qc_defects'), wude_defects: N('wude-daily','d_total'),
      amaha_waste_pct: N('amaha-daily','w_pct'),   mahelet_waste_pct: N('liu-daily','waste'),
      amaha_stopped_for_board: ay_(amaha, 'b_short'),
      amaha_which_board: amaha.b_shortw || '',
      alemaya_shortages: N('alemaya-daily','sh_flagged'),
      alemaya_stopped_production: ay_(yord, 'sh_stopped'),
      alemaya_which: yord.sh_what || '',
      wude_pass_rate: N('wude-daily','i_rate'),
      /* quality is Wude's alone now (the Chairman, 8 Oct 2026): Mahelet is
         not asked, so there is no second count to disagree with hers */
      /* the site is Elyas's alone now (the Chairman, 8 Oct 2026) */
      elyas_jobs_finished: N('elyas-daily','j_done'),
      offcut_m2_received_by_store: N('alemaya-daily','k_offin'),
      offcut_m2_sent_by_factory: sentOut,
      /* already checked in code: pairs that differ by more than a tenth, where
         both reports were actually filed */
      mismatches_found_in_code: contradictions_(d),
      /* and inside one report: a part bigger than its whole, sources that do
         not add up to their total (oddFigures in forms.js) */
      cannot_be_right_within_one_report: oddIn_(d),
      /* what each person says they wait on or need from someone else */
      who_is_waiting_on_whom: waitsOn_(d)
    };
  },
  ask:'These figures come from different people describing the same day. Where two of them '+
      'cannot both be true, say which two and by how much. A report can also disagree with '+
      'itself — cannot_be_right_within_one_report lists those; name each one and who has to '+
      'correct it. A null is a report that was never '+
      'filed — that is a gap, not a disagreement, and you must never describe it as somebody '+
      'having recorded zero. Do not reach: a small difference is rounding or timing. A '+
      'production figure that disagrees with the operations figure, or a factory stopped for '+
      'a board the store says it had, is worth the Chairman’s time. '+
      'who_is_waiting_on_whom is what each person wrote about waiting on, or needing, someone '+
      'else — every department, and Rovestone. Read them side by side: two people each waiting '+
      'on the other over the same job or order, or one saying a thing was sent and the other '+
      'that it never came, is a job nobody is moving. Name both people, the thing, and since when.' },

{ id:'decide', en:'What to decide', am:'ምን መወሰን እንዳለበት', last:true,
  facts: function (d) {
    return {
      open_decisions: decisionsBiting_(d),
      already_decided: SETTLED,
      note: 'cost_today is null where today was not one of the days this one costs anything. '+
            'already_decided is settled: never raise it as open or ask him to decide it again',
      asked_of_the_chairman_today: askedOfChair_(d)
    };
  },
  ask:'These are decisions the Chairman has not made. Do not list them all back — he wrote '+
      'them. Take the ones with a cost_today and give each one sentence: what it cost today, '+
      'then what to do. '+
      'Where "yours" is true, the answer is a commercial choice and not something you can '+
      'deduce — do NOT pick a side. Say what each answer would mean and leave it with him. '+
      'Everywhere else the paper contradicts itself and there is a right answer, so say it '+
      'plainly. '+
      'Never attribute a figure to a document unless the detail says so — getting which '+
      'document holds which number backwards is worse than saying nothing. '+
      'Where a decision blocks documents from being printed, say that first: time spent not '+
      'deciding it is the only cost here that compounds. At most 150 words. If nothing bit '+
      'today, name the decision nearest to biting and stop. '+
      'People also asked him for decisions in today\u2019s reports (asked_of_the_chairman_today): '+
      'give each one its own line — who asks, what, the options they give and by when — and '+
      'do not pick a side.' },

{ id:'brief', en:'The Chairman’s brief', am:'የሊቀመንበሩ ማጠቃለያ', last:true,
  facts: function (d) {
    return { date: d.dayLabel, instructions: d.instructions,
             asked_of_the_chairman_today: askedOfChair_(d),
             rules_broken_today: rulesBroken_(d) };
  },
  ask:'Below is what the other agents found today. Write the Chairman five lines at most. '+
      'Lead with the thing that costs the most money or will if nobody moves. Do not '+
      'summarise everything — leave out what is merely normal. If the day was ordinary, '+
      'say so in one line and stop. Name people only where a person has to act. '+
      'An instruction from the Chairman that is past its date and still open belongs in the '+
      'brief — name who has it and how many days over it is. '+
      'Every decision someone asked of him in today\u2019s reports (asked_of_the_chairman_today) '+
      'goes in the brief as well, on top of the five lines: who asks, what, the options they '+
      'give and by when. Do not choose for him. '+
      'Do not join two findings into one cause unless a report says that is the cause. '+
      'Everything in rules_broken_today goes in the brief too, every time, on top of the five '+
      'lines — one line each: what happened, who, in their words. It is not about today\u2019s '+
      'money; it is about whether the work and the reports can be trusted. And where the '+
      'readers found two people each waiting on the other, that job goes in: nobody is moving it.' }
];

/* ------------------------------------------------------------------ *
 *  The run                                                            *
 * ------------------------------------------------------------------ */

/* The morning trigger: close yesterday, have the agents read it, send one
   email. On a Monday that is Sunday — the close of the week, done at 9 PM
   by the watch; this only finishes what the watch did not. */
function dailyRun() { return ran_('daily', dailyRun_); }
function dailyRun_() {
  var day = addDays_(todayAddis_(), -1);
  var warn = [];
  /* a report the Sheet got late last night and the database did not: in
     before the close counts it (Mirror.js) */
  try { mirrorWatch_(); } catch (e) { Logger.log('mirror: %s', e.message); }
  /* A day whose close failed (forms.js unreadable, Firestore down, a quota)
     was never closed again: no fines, no rule lines, and no history for next
     week's "twice in a row". Each morning closes any of the last seven days
     that was owed something and has no ledger, oldest first, before
     yesterday. */
  var caught = [];
  try { caught = catchUp_(day); }
  catch (e) { warn.push('Catching up missed days: ' + e.message); }
  /* Sunday: the week's weekly reports, made from its daily reports and sent
     (Weekly.js) — before anything below can return */
  try { weeklyIfDue_('morning:'); }
  catch (e) { Logger.log('weekly reports: %s', e.message); warn.push('Weekly reports: ' + e.message); }
  /* Last month, from the 3rd to the 6th. Not closed yet — it waited for a
     Sunday 1st, or its own run on the 2nd failed — it is closed now, and
     again each morning until it is. Closed, its Pay tab is written again from
     the stored lines, so what he cancelled on the 4th is off by the 5th.
     Done before yesterday's close, so a failure there cannot cost the month. */
  var dom = Number(todayAddis_().slice(8));
  if (dom >= 3 && dom <= 6 && !monthlyWaits_(todayAddis_())) {
    var prevM = prevMonthStart_(todayAddis_()).slice(0, 7);
    var monthDone = null;
    try { monthDone = fsQuery_('months', [['month', 'EQUAL', prevM]], null).length > 0; }
    catch (e) { warn.push('Month: ' + e.message); }
    if (monthDone === false) {
      try { ran_('month', function () { return monthlyPack_(prevM); }); }
      catch (e) { warn.push('Month: ' + e.message); }
    } else if (monthDone) {
      try { refreshPay_(prevM); }
      catch (e) { Logger.log('pay refresh: %s', e.message); warn.push('Pay tab: ' + e.message); }
    }
  }
  /* The credit reminders, the Sheet tabs, the permit alerts, the bot's
     leads and the leads & jobs register used to be done here, before the
     close. 13 Oct 2026: with them, Monday's run took 322 s with nothing to
     close, Google stops a run at six minutes, and Tuesday's was stopped
     before it closed Monday — no ledger, no reading, no email, no error. They are the watch's now, after 7 AM, one a look
     (morningChores_). This run closes the day and reads it, nothing else. */
  /* Yesterday was Sunday: the week. The watch closed it at 9 PM and sent
     its summary if all went well; whatever it did not do is done now — the
     summary itself by the watch, in a look of its own (weekPackIfOwed_).
     The week's summary is its reading — the agents read working days. */
  if (dow_(day) === 0 && day >= WEEK_FROM_) {
    var wk = weekEnd_(day);
    try { bonusStanding_(day); }
    catch (e) { Logger.log('bonus standing: %s', e.message); warn.push('Bonuses so far: ' + e.message); }
    return { period: day, warn: warn.concat(wk.warn),
             note: weekNote_(wk) +
                   (caught.length ? '; also closed ' + caught.join(', ') + ', which had been missed' : '') };
  }
  /* a week whose close or summary failed is mended on the mornings after */
  var lastSun = addDays_(day, -dow_(day));
  if (lastSun >= WEEK_FROM_) {
    try { warn = warn.concat(weekEnd_(lastSun).warn); }
    catch (e) { warn.push('Closing the week to ' + lastSun + ': ' + e.message); }
  }
  /* A day before counting starts is nobody's: it is not closed, not read and
     not mailed. 5 Oct 2026: the cards were not out, nobody could report, and
     the morning would have closed Monday and mailed him "19 due, 0 filed"
     for it. Before, a day before LEDGER_START was closed at no charge — the
     practice weeks of September, when the team was being shown the system. */
  var start = prop_('LEDGER_START', '');
  if (start && day < start) {
    return { period: day, warn: warn,
             note: 'before counting starts (' + start + ') — not closed' +
                   (caught.length ? '; also closed ' + caught.join(', ') + ', which had been missed' : '') };
  }
  return closeAndRead_(day, warn, caught, '');
}

/* Close a working day, have the agents read it, send the morning email —
   from the morning run, or from the watch when that run did not finish. */
function closeAndRead_(day, warn, caught, by) {
  var c = closeDay_(day);
  /* the month's bonuses so far, for the Bonuses section of his page */
  try { bonusStanding_(day); }
  catch (e) { Logger.log('bonus standing: %s', e.message); warn.push('Bonuses so far: ' + e.message); }
  var owed = c.ledger.reduce(function (s, l) { return s + (l.amount || 0); }, 0);
  var done = { period: day, warn: warn,
               note: (c.due.length ? c.due.length + ' due, ' + c.filed.length + ' filed, ' +
                                     fmt_(owed) + ' Birr in report fines'
                                   : 'nothing was due') +
                     (caught.length ? '; also closed ' + caught.join(', ') + ', which had been missed' : '') +
                     by };
  (c.warn || []).forEach(function (w) { warn.push(w); });
  if (!c.due.length) return done;
  runOn_(c, false, { warn: warn });
  return done;
}

/* The watch's net under the morning run. Google stops a run at six minutes
   and a stopped run leaves nothing: no ledger, no health line, no failure
   email (13 Oct 2026 — Monday was never closed). From 7:30, when the morning
   run is long over and has left no line on /health/daily, a working
   yesterday that was owed reports and has no ledger is closed here, read
   and mailed as the morning would have. One look
   an hour: a failed close mails him (ran_) and pays the model, so not every
   ten minutes. */
var MISSED_FROM_ = '07:30';
var MISSED_RETRIES_ = 3;               /* a failed morning close, tried again at most this often a day */
function closeMissed_() {
  if (Utilities.formatDate(new Date(), tz_(), 'HH:mm') < MISSED_FROM_) return false;
  var today = todayAddis_();
  var day = addDays_(today, -1);
  /* a Sunday is the week's, closed at 9 PM: the morning after only mends it
     (weekMissed_ below, when that morning did not finish) */
  if (dow_(day) === 0 && day < WEEK_FROM_) return false;
  var start = prop_('LEDGER_START', '');
  if (start && day < start) return false;
  /* looked at once an hour, before anything is read, so a Firestore or
     forms.js failure here cannot hold up every look */
  var props = PropertiesService.getScriptProperties();
  var hour = today + 'T' + Utilities.formatDate(new Date(), tz_(), 'HH');
  /* (named MISSED_TRY until 20 Oct 2026; renamed so the change below took
     effect within the hour it went live) */
  if (props.getProperty('MISSED_LOOK') === hour) return false;
  props.setProperty('MISSED_LOOK', hour);
  if (dow_(day) === 0) return weekMissed_(today, day, props);
  /* closed — but perhaps never read (readMissed_) */
  var led = fsGet_('ledger/' + day);
  if (led) return readMissed_(today, day, led, props);
  /* the morning run, finished, writes its line on /health/daily. Only a run
     that left no line since 6 AM (stopped, or never started) is the net's;
     and no line at all is a new system, not a stopped run.
     A run that FAILED is tried again too, an hour apart, at most three
     times a day (20 Oct 2026: the database had used its free day of reads
     until 10 AM; the 06:44 run failed, and Monday would have waited for
     Wednesday's morning). Each failed try mails him, so three, not more. */
  var h = fsGet_('health/daily');
  if (!h) return false;
  var sinceSix = h.at && h.at.getTime() >= dayStart_(today).getTime() + 6 * 3600 * 1000;
  if (sinceSix) {
    if (h.ok !== false) return false;
    var r = String(props.getProperty('MISSED_RETRY') || '').split(':');
    var tries = r[0] === today ? Number(r[1]) || 0 : 0;
    if (tries >= MISSED_RETRIES_) return false;
    props.setProperty('MISSED_RETRY', today + ':' + (tries + 1));
  }
  if (!owedOn_(loadSchedule_(), day).length) return false;
  ran_('daily', function () {
    var warn = [], caught = [];
    try { caught = catchUp_(day); }
    catch (e) { warn.push('Catching up missed days: ' + e.message); }
    return closeAndRead_(day, warn, caught, ' — closed by the ten-minute watch at ' +
                         Utilities.formatDate(new Date(), tz_(), 'HH:mm') +
                         (sinceSix ? '; the morning run failed' : '; the morning run did not finish'));
  });
  return true;
}

/* Monday, when the morning run left no line since 6 AM (or one that says
   it failed): what that run does on a Monday — the week mended (weekEnd_:
   Sunday's close if it is missing, the summary marked owed) — done here,
   and its line written. 16 Nov 2026: the 06:44 run was stopped in the
   week's summary and left nothing; this net stood back because yesterday
   was a Sunday, and his page said "Morning close has not run" all day. At
   most three tries a day, as above. */
function weekMissed_(today, sunday, props) {
  var h = fsGet_('health/daily');
  if (!h) return false;
  var sinceSix = h.at && h.at.getTime() >= dayStart_(today).getTime() + 6 * 3600 * 1000;
  if (sinceSix) {
    if (h.ok !== false) return false;
    var r = String(props.getProperty('MISSED_RETRY') || '').split(':');
    var tries = r[0] === today ? Number(r[1]) || 0 : 0;
    if (tries >= MISSED_RETRIES_) return false;
    props.setProperty('MISSED_RETRY', today + ':' + (tries + 1));
  }
  ran_('daily', function () {
    var wk = weekEnd_(sunday), warn = wk.warn.slice();
    try { bonusStanding_(sunday); }
    catch (e) { Logger.log('bonus standing: %s', e.message); warn.push('Bonuses so far: ' + e.message); }
    return { period: sunday, warn: warn,
             note: weekNote_(wk) + ' — by the ten-minute watch at ' +
                   Utilities.formatDate(new Date(), tz_(), 'HH:mm') +
                   (sinceSix ? '; the morning run failed' : '; the morning run did not finish') };
  });
  return true;
}

/* Closed, but never read. 23 Oct 2026: the 06:44 run saved Thursday's
   ledger at 6:45, then the AI's reading went past Google's six minutes — no
   line on /health/daily, no reading on his page, no email, no WhatsApp
   brief, his page in red all day — and the net above stood back because the
   ledger was there. From 7:30, a closed yesterday with no line since 6 AM,
   or a line that says it failed, is read here in a run of its own, from the
   closed day's own lines: not closed again, its fines as they were charged.
   At most three tries a day, as above — each one pays the model. A reading
   already saved after the close (the run stopped later, on the email or
   the brief) is not read and mailed a second time; its line is written. */
function readMissed_(today, day, led, props) {
  var h = fsGet_('health/daily');
  if (!h) return false;
  var sinceSix = h.at && h.at.getTime() >= dayStart_(today).getTime() + 6 * 3600 * 1000;
  if (sinceSix && h.ok !== false) return false;
  var closedAt = led.closedAt && led.closedAt.getTime ? led.closedAt : null;
  var hm = function (t) { return Utilities.formatDate(t, tz_(), 'HH:mm'); };
  var head = (led.lines || []).length + ' due, ' + fmt_(led.total || 0) + ' Birr in report fines — closed' +
             (closedAt ? ' at ' + hm(closedAt) : '');
  var a = fsGet_('analysis/' + day);
  if (a && !a.provisional && a.ranAt && a.ranAt.getTime && (!closedAt || a.ranAt >= closedAt)) {
    health_('daily', { ok: true, period: day, warn: [],
                       note: head + '; read at ' + hm(a.ranAt) + ', the run stopped after the reading' });
    return false;
  }
  var r = String(props.getProperty('MISSED_READ') || '').split(':');
  var tries = r[0] === today ? Number(r[1]) || 0 : 0;
  if (tries >= MISSED_RETRIES_) return false;
  props.setProperty('MISSED_READ', today + ':' + (tries + 1));
  ran_('daily', function () {
    var warn = [];
    try { bonusStanding_(day); }
    catch (e) { Logger.log('bonus standing: %s', e.message); warn.push('Bonuses so far: ' + e.message); }
    var c = closeDay_(day, { write: false });
    c.ledger = led.lines || [];
    c.ruleLines = led.ruleLines || [];
    c.ruleErrors = led.ruleErrors || [];
    (c.warn || []).forEach(function (w) { warn.push(w); });
    if (c.ledger.length) runOn_(c, false, { warn: warn });
    return { period: day, warn: warn,
             note: head + '; read by the ten-minute watch at ' + hm(new Date()) +
                   (sinceSix ? '; the morning reading failed' : '; the morning run stopped before the reading') };
  });
  return true;
}

/* What the morning run did before the close until 13 Oct 2026, done by the
   watch from 7 AM instead: each chore once a day, one chore a look, in a
   look that read nothing, so no look runs long. A chore that fails is tried
   again the next hour. True when a chore ran. */
var CHORES_FROM_HOUR_ = 7;
var MORNING_CHORES_ = [
  ['extras', function (today) {
    var schedule = loadSchedule_();
    /* supplier credit two days from its pay-by date: a reminder to Selam
       and Getachew (Credit.js) — every morning, Sunday too */
    try { creditReminders_(today); } catch (e) { Logger.log('credit reminders: %s', e.message); }
    /* the Sheet tab the legal check reads wages and signing dates from
       (Legal.js): made, and new staff added, before a Sunday needs it */
    try { legalStaffTab_(schedule); } catch (e) { Logger.log('legal tab: %s', e.message); }
    /* and the tabs the specialists read: budgets, the legal & compliance
       register, the maintenance plan (Registers.js) */
    try { registersEnsure_(); routePlacesEnsure_(); } catch (e) { Logger.log('register tabs: %s', e.message); }
    /* a permit, licence or filing coming due — to its owner, at 14, 7 and 1 days (Owners.js) */
    try { permitAlerts_(today, schedule); } catch (e) { Logger.log('permit alerts: %s', e.message); }
  }],
  ['register', function (today) {
    /* the Klever Kitchen bot's leads and jobs, read fresh (Botfeed.js) — a
       failure there leaves the last copy standing */
    try { botFeedRefresh_(); PropertiesService.getScriptProperties().setProperty('BOTFEED_DAY', today); }
    catch (e) { Logger.log('bot feed: %s', e.message); }
    /* his leads and jobs: built again (a lead goes quiet by the calendar
       alone) and the morning's note written (Register.js) */
    registerBuild_(today, true);
  }]
];
function morningChores_() {
  if (Number(Utilities.formatDate(new Date(), tz_(), 'HH')) < CHORES_FROM_HOUR_) return false;
  var today = todayAddis_();
  var props = PropertiesService.getScriptProperties();
  var hour = today + 'T' + Utilities.formatDate(new Date(), tz_(), 'HH');
  for (var i = 0; i < MORNING_CHORES_.length; i++) {
    var name = MORNING_CHORES_[i][0];
    if (props.getProperty('CHORE_' + name) === today) continue;
    if (props.getProperty('CHORE_TRY_' + name) === hour) continue;
    props.setProperty('CHORE_TRY_' + name, hour);
    MORNING_CHORES_[i][1](today);
    props.setProperty('CHORE_' + name, today);
    return true;
  }
  return false;
}

/* The days in the week before `day` that were owed a report, could be
   charged (on or after LEDGER_START) and have no ledger — closed now. */
function catchUp_(day) {
  var start = prop_('LEDGER_START', '');
  var from = addDays_(day, -7);
  if (start && from < start) from = start;
  if (from >= day) return [];
  var have = {};
  ledgersBetween_(from, day).forEach(function (d) { have[d.day] = d; });
  var schedule = loadSchedule_();
  var done = [];
  /* a day closed before a filing was moved into it or out of it (Moves.js) */
  var redo = typeof movedDaysToRedo_ === 'function' ? movedDaysToRedo_(have) : {};
  for (var d = from; d < day; d = addDays_(d, 1)) {
    /* a Sunday whose week was closed at 9 PM and whose day was never finished */
    if (have[d] && have[d].dayOpen) { closeDay_(d, { part: 'day', doc: have[d] }); done.push(d); continue; }
    if (have[d] && redo[d]) { closeDay_(d); done.push(d); continue; }
    if (have[d] || !owedOn_(schedule, d).length) continue;
    closeDay_(d);
    done.push(d);
  }
  return done;
}

/* The Chairman's button: today so far. Nothing is written to the ledger —
   a charge is only final once the day has closed — and everything it sends
   says so. */
function runAgents(opts) {
  var c = closeDay_(todayAddis_(), { write: false, asOf: new Date() });
  runOn_(c, true, opts);
}

/* `quiet`: the reading goes to the Chairman's page and nowhere else — no
   email, no Sheet rows. That is the run a new report sets off (runIfNew_):
   twenty emails a day would bury the one he reads in the morning. */
function runOn_(c, provisional, opts) {
  var quiet = !!(opts && opts.quiet);
  var d = gather_(c, provisional);
  var results = askAll_(d);
  /* the week's schedule, and what happened in it, at the end of the brief
     (Week.js — the user, 26 Oct 2026) */
  weekIntoBrief_(results, d);
  /* the Sheet copy and the email each fail alone, said in the run's warnings:
     neither may cost the reading on his page (15 Oct 2026) */
  var warn = (opts && opts.warn) || [];
  if (!quiet) {
    try { writeAnalysis_(results, d); }
    catch (e) { Logger.log('analysis tab: %s %s', e.message, where_(e)); warn.push('The Sheet copy of the reading was not written: ' + e.message + where_(e)); }
  }
  publishAnalysis_(results, d);
  /* each owner's copy of their agents' readings — the closed day only (Owners.js) */
  if (!provisional) {
    try { deliverReadings_(results.map(function (r) { return { id: r.id, en: r.en, am: r.am, text: r.text }; }), d.day, 'morning'); }
    catch (e) { Logger.log('readings to owners: %s', e.message); }
  }
  if (!quiet) {
    try { mailAnalysis_(results, d); }
    catch (e) { Logger.log('analysis mail: %s %s', e.message, where_(e)); warn.push('The morning email did not go: ' + e.message + where_(e)); }
  }
  /* the morning's brief to his WhatsApp (Wa.js) — the closed day only, not a mid-day look */
  if (!quiet && !provisional) waSendBrief_(results, d);
}

/* Writes nothing, sends nothing, spends nothing on the model. Use this to see
   the facts each agent would be given before letting any of it near Gemini.
   Pass a day ('2026-10-01') or leave it empty for yesterday. */
function previewAgents(day) {
  day = day || addDays_(todayAddis_(), -1);
  var d = gather_(closeDay_(day, { write: false }), true);
  Logger.log('%s — %s reports filed, %s due', d.dayLabel, d.filed.length, d.ledger.length);
  AGENTS.forEach(function (a) {
    if (a.last) return;
    Logger.log('\n--- %s ---\n%s', a.en, JSON.stringify(a.facts(d), null, 1).substring(0, 1500));
  });
}

/* one read of the day, shared by all fifteen */
function gather_(c, provisional) {
  /* The ledger carries the id the site uses — liu, abrham-g, betty. Those are
     handles, not names, and "Liu did not file" is not a sentence the Chairman
     should have to translate. Mahelet is called Liu nowhere except in this
     codebase. */
  var all = c.ledger.map(function (l) {
    return { person: l.name, id: l.person, report: l.reportName, reportId: l.report,
             due: l.due, status: l.status, amount: l.amount, why: l.why };
  });
  /* Klever's figures are Klever's (17 Oct 2026, Rovestone's own pages): the
     people of a sister company (`company` in forms.js — Rovestone, Meri,
     Lemi Kura) are not in "N of M filed" or the late-and-missing list; their
     day is one line of its own (`sisters`) and the sister reading reads
     their filings. */
  var coOf = {};
  ((c.schedule && c.schedule.people) || []).forEach(function (p) { if (p.company) coOf[p.id] = p.company; });
  var ledger = all.filter(function (l) { return !coOf[l.id]; });
  var sisters = all.filter(function (l) { return coOf[l.id]; })
    .map(function (l) { return Object.assign({ company: coOf[l.id] }, l); });
  return {
    day: c.day,
    when: dayStart_(c.day),
    dayLabel: dayLabel_(c.day),
    provisional: !!provisional,
    filed: c.filed,
    recent: c.filings,
    before: c.before,
    schedule: c.schedule,
    due: c.due,
    names: c.names,
    ledger: ledger,
    sisters: sisters,
    coOf: coOf,
    ruleLines: c.ruleLines || [],
    ruleErrors: c.ruleErrors || [],
    weekWaiting: c.weekWaiting || [],
    instructions: instructionsOn_(c.day, c.names)
  };
}

/* What the Chairman asked of people, as it stands at the end of the day:
   what is past its date and still open, and what was closed today. Read in
   code, so the brief is told who is late with what rather than left to spot
   it. If the collection cannot be read — the rules not yet published — the
   run goes on without it rather than losing the day. */
function instructionsOn_(day, names) {
  var all;
  try { all = fsQuery_('instructions', [], null); }
  catch (e) { return { overdue: [], closed_today: [], note: 'instructions could not be read' }; }
  var overdue = [], closed = [], auto = 0;
  all.forEach(function (i) {
    var who = (names && names[i.to]) || i.to;
    /* the script's own alerts and reminders are not his instructions (the bug hunt, 15 Oct 2026) */
    if (i.by === 'alert' || i.by === 'reminder') { if (i.status === 'open') auto++; return; }
    if (i.status === 'open' && i.due <= day) {
      overdue.push({ who: who, what: i.text, due: i.due,
                     days_over: Math.round((dayStart_(day) - dayStart_(i.due)) / 86400000) });
    }
    if (i.status === 'done' && i.doneAt && dayOf_(i.doneAt) === day) {
      closed.push({ who: who, what: i.text, due: i.due, note: i.note || '',
                    on_time: dayOf_(i.doneAt) <= i.due });
    }
  });
  overdue.sort(function (a, b) { return b.days_over - a.days_over; });
  return { overdue: overdue, closed_today: closed, automatic_alerts_still_open: auto };
}

/* Claude or Gemini — whichever the Chairman chose; see Brain.js */
function askAll_(d) {
  var first = AGENTS.filter(function (a) { return !a.last; });
  var out = [];

  if (!brain_().key) {
    return AGENTS.map(function (a) {
      return { id:a.id, en:a.en, am:a.am,
               text:'(No model key set — CLAUDE_KEY or GEMINI_KEY. The facts below were still calculated.)',
               facts:a.last ? {} : a.facts(d) };
    });
  }

  /* each agent's figures worked out once, and alone: one that throws is
     said so, and the rest still read (the bug hunt, 15 Oct 2026 — one bad
     facts function took every morning reading down, and each was worked
     out twice, its Firestore reads with it) */
  var facts = first.map(function (a) {
    try { return { ok: true, f: a.facts(d) }; }
    catch (e) { Logger.log('facts %s: %s', a.id, e.message); return { ok: false, err: e.message }; }
  });
  var asked = first.filter(function (a, i) { return facts[i].ok; });
  /* Mid-day, the cost (the owner, 3 Nov 2026: "the API is up to 4 dollars a
     day"). Every new report set off all twenty-five readers, each thinking
     at length — half of what was paid was that thinking. So a look at today
     so far thinks little, and a reader whose own figures are the same as at
     the last look keeps what it said then: only the readers a new report
     touched are asked again. The morning's reading of the closed day is
     asked whole, and thinks as before. */
  var quick = !!d.provisional;
  var kept = quick ? reuseGet_(d.day) : {}, hash = {};
  var again = asked.filter(function (a) {
    hash[a.id] = regHash_(promptFor_(a, facts[first.indexOf(a)].f, d, true));
    return !reused_(kept[a.id], hash[a.id]);
  });
  /* all at once. One after another would sit near the six-minute limit. */
  var fresh = aiAskAll_(again.map(function (a) { return promptFor_(a, facts[first.indexOf(a)].f, d); }), undefined, quick);
  var texts = asked.map(function (a) {
    var i = again.indexOf(a);
    return i < 0 ? kept[a.id].t : fresh[i];
  });
  first.forEach(function (a, i) {
    if (!facts[i].ok) {
      out.push({ id:a.id, en:a.en, am:a.am, facts:{ error: facts[i].err },
                 text:'(The figures for this reading could not be worked out: ' + facts[i].err + ')' });
      return;
    }
    out.push({ id:a.id, en:a.en, am:a.am, facts:facts[i].f, text:texts[asked.indexOf(a)] });
  });

  /* the decision agent reads the day; the brief reads everything, so they run
     in that order and not at the same time */
  var decide = AGENTS.filter(function (a) { return a.id === 'decide'; })[0];
  if (decide) {
    var df = decide.facts(d);
    hash[decide.id] = regHash_(promptFor_(decide, df, d, true));
    out.push({ id:decide.id, en:decide.en, am:decide.am, facts:{}, decision:true,
               text:reused_(kept[decide.id], hash[decide.id]) ? kept[decide.id].t
                                                            : aiAsk_(promptFor_(decide, df, d), undefined, quick) });
  }

  /* the brief reads everything above it — the readings that came, not the errors */
  var brief = AGENTS.filter(function (a) { return a.id === 'brief'; })[0];
  if (brief) {
    var digest = out.filter(function (r) { return !aiFailed_(r.text); })
      .map(function (r) { return '## ' + r.en + '\n' + r.text; }).join('\n\n');
    var bf = brief.facts(d);
    hash[brief.id] = regHash_(promptFor_(brief, bf, d, true) + '\n\n' + digest);
    out.push({ id:brief.id, en:brief.en, am:brief.am, facts:{}, last:true,
               text:reused_(kept[brief.id], hash[brief.id]) ? kept[brief.id].t
                                                          : aiAsk_(promptFor_(brief, bf, d) + '\n\n' + digest, 2000, quick) });
  }
  out.forEach(function (r) { r.failed = aiFailed_(r.text); });
  if (quick) reusePut_(d.day, out, hash);
  return out;
}

/* What each reader said at the last look at today, with the figures it was
   given then (as a hash), kept six hours. A reading that failed is never
   kept: it is asked again. */
function reused_(k, h) {
  return !!(k && k.h === h && k.t && !aiFailed_(k.t));
}
function reuseGet_(day) {
  try {
    var t = CacheService.getScriptCache().get('reuse:' + day);
    return t ? JSON.parse(t) : {};
  } catch (e) { return {}; }
}
function reusePut_(day, out, hash) {
  var keep = {};
  out.forEach(function (r) {
    if (hash[r.id] && !r.failed) keep[r.id] = { h: hash[r.id], t: r.text };
  });
  try { CacheService.getScriptCache().put('reuse:' + day, JSON.stringify(keep), 21600); }
  catch (e) { Logger.log('reuse keep: %s', e.message); }
}

/* `forHash`: the prompt without the lines every new report changes (who is
   in so far, who left blanks) — what tells whether this reader's own
   figures moved since the last look. */
function promptFor_(agent, facts, d, forHash) {
  return [
    'You are one of fifteen analysts reading a single day at Klever Küche, a kitchen',
    'cabinet manufacturer in Addis Ababa. Prices are in Birr; the production target is',
    '40 m² a day and the margin floor is 6,000 Birr per m².',
    '',
    'You are the ' + agent.en + ' analyst. Nobody else will cover your subject, and you',
    'should not cover theirs.',
    '',
    'Every number below was already calculated in code, from the reports as they were',
    'filed. Do not recalculate anything, and do not list numbers back — the Chairman can',
    'already see them. Write about what they mean. The arithmetic is right; an answer',
    'someone typed can still be wrong, and those found are listed below.',
    '',
    'At most ' + (agent.words || 120) + ' words, short bullets. Write plainly, the way you would say it to the',
    'Chairman standing in the factory: no adjectives doing the work of evidence, no',
    'headline labels in bold, nothing dressed up. "Edge banding stopped work for three',
    'hours" — not "edge banding is plaguing the shop floor". If your subject had an ordinary day,',
    'say so in one line rather than finding something to say.',
    '',
    'null means the figure was not given: the report never came, or it came with that',
    'question left blank. It is never zero, none, nil, "no complaints" or "all answered" —',
    'say "not reported" or "left blank", and draw nothing from it.',
    '',
    'A list of seven values runs oldest to newest; the days are ' + weekLabels_(d) + '.',
    'null in it is a day that report was owed and not filed; "not answered" is a day it',
    'came with this question blank; "not due" is a day nobody owed it (a Sunday, or a day',
    'the letter excuses); "not tracked" is a day before the ledger began keeping count, or',
    'before the restart — nothing then counts against anyone.',
    'Only null is a miss. When you count days in a row, count only those. Use the week only',
    'where it changes what today means — a third day running, a slide that started on Monday.',
    'Name a day by the label above, not by counting back.',
    actingLine_(d),
    '',
    'YOUR QUESTION: ' + agent.ask,
    '',
    '--- ' + d.dayLabel + (d.provisional ? ' — SO FAR TODAY, the day is not over' : '') + ' ---',
    forHash ? '' :
    d.provisional ? soFar_(d)
                  : 'Reports that were due today and never arrived: ' +
                    (notFiled_(d).join('; ') || 'none — everything was filed'),
    forHash ? '' : 'Reports that came in with questions left blank: ' +
      (leftBlank_(d).join('; ') || 'none'),
    oddBlock_(d),
    '',
    JSON.stringify(facts, null, 1),
    saidBlock_(agent, d)
  ].join('\n');
}

/* Which day "today" means in the reading. The morning reads the day just
   closed and says what to do on the next working day — on a Sunday that is
   Monday, and the Sunday reading of 11 Oct 2026 told Amaha what to make
   "today", a day the factory is shut. */
function actingLine_(d) {
  var act = d.provisional ? d.day : addDays_(d.day, 1);
  while (closed_(act)) act = addDays_(act, 1);
  var run = todayAddis_();
  if (act === run) return 'What to do is for today, ' + dayLabel_(act) + '.';
  var wd = Utilities.formatDate(new Date(act + 'T12:00:00' + ADDIS_), tz_(), 'EEEE').toUpperCase();
  return 'What to do is for ' + dayLabel_(act) + ', the next working day, not for today (' + dayLabel_(run) + '). ' +
         'Where you would write "today", write "on ' + dayLabel_(act) + '", and head the last part ' + wd + ', not TODAY.';
}

/* "Tue 22 Sep, … Mon 28 Sep (today)" — the first reading called a figure
   filed at 1 AM on Saturday "Friday's", counting back along a bare list */
function weekLabels_(d) {
  var out = [];
  for (var i = 6; i >= 0; i--) {
    var day = addDays_(d.day, -i);
    out.push(Utilities.formatDate(new Date(day + 'T12:00:00' + ADDIS_), tz_(), 'EEE d MMM') +
             (i === 0 ? ' (today)' : ''));
  }
  return out.join(', ');
}

/* the answers that cannot be right, found in code — see oddIn_ */
function oddBlock_(d) {
  var odd = oddIn_(d);
  if (!odd.length) return 'Answers that cannot be right as written: none found.';
  return 'Answers that cannot be right as written, found in code — the report says one ' +
         'thing in one place and another elsewhere, or a part is bigger than its whole. Do not ' +
         'reason from these figures or from anything worked out of them; if one is in your ' +
         'subject, say it cannot be relied on until the person corrects it:\n' +
         odd.map(function (o) { return '- ' + o.who + ', ' + o.report + ': ' + o.what; }).join('\n');
}

function readReply_(res) {
  if (!res || res.getResponseCode() !== 200) {
    return '(no answer — HTTP ' + (res ? res.getResponseCode() : '?') + ')';
  }
  try {
    var b = JSON.parse(res.getContentText());
    return String(b.candidates[0].content.parts[0].text).trim();
  } catch (e) {
    return '(could not read the reply)';
  }
}

/* ------------------------------------------------------------------ *
 *  Output                                                             *
 * ------------------------------------------------------------------ */

var ANALYSIS_TAB_ = 'Daily Analysis';

function writeAnalysis_(results, d) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(ANALYSIS_TAB_);
  if (!sh) {
    sh = ss.insertSheet(ANALYSIS_TAB_);
    sh.appendRow(['Date', 'Agent', 'Finding']);
    sh.setFrozenRows(1);
  }
  var day = d.day + (d.provisional ? ' (so far)' : '');
  var rows = results.map(function (r) { return [day, r.en, cell_(r.text)]; });
  if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, 3).setValues(rows);
}

/* The sister companies' day, one line under Klever's figures (17 Oct 2026):
   "Rovestone: 0 of 1 in · Meri Block Board: 1 of 1 in". No fines — not
   Klever staff. Empty when none of their reports was due. */
var SISTER_NAMES_ = { rovestone: 'Rovestone', meri: 'Meri Block Board', realestate: 'Real Estate & Construction (Lemi Kura)' };
function sisterLine_(d) {
  var by = {}, order = [];
  (d.sisters || []).forEach(function (l) {
    if (!by[l.company]) { by[l.company] = { due: 0, inn: 0 }; order.push(l.company); }
    by[l.company].due++;
    if (l.status === 'On time' || l.status === 'LATE') by[l.company].inn++;
  });
  if (!order.length) return '';
  return '<div style="font-size:12.5px;color:#66716d;margin:-8px 0 18px">Sister companies (no fines): ' +
    order.map(function (co) {
      return esc_(SISTER_NAMES_[co] || co) + ' ' + by[co].inn + ' of ' + by[co].due + ' in';
    }).join(' · ') + '</div>';
}

function mailAnalysis_(results, d) {
  var brief = results.filter(function (r) { return r.id === 'brief'; })[0];
  var decide = results.filter(function (r) { return r.decision; })[0];
  var rest = results.filter(function (r) { return !r.last && !r.decision; });
  var owed = d.ledger.reduce(function (a, l) { return a + l.amount; }, 0);
  var missing = d.ledger.filter(function (l) { return l.status === 'MISSING'; }).length;
  var ins = d.instructions || { overdue: [] };

  var html =
    '<div style="font-family:Helvetica,Arial,sans-serif;max-width:680px;color:#141b1a">' +
    '<h2 style="font-size:18px;margin:0 0 2px">Klever — ' +
      (d.provisional ? 'today so far' : 'the day') + '</h2>' +
    '<div style="color:#66716d;font-size:13px;margin-bottom:18px">' + esc_(d.dayLabel) +
      (d.provisional ? ' · asked for from your page — nothing below is charged yet' : '') +
    '</div>' +

    '<table width="100%" cellpadding="0" cellspacing="6" style="margin:0 -6px 18px;' +
      'font-family:monospace"><tr>' +
      tile_('FILED', d.ledger.filter(function (l) { return l.status !== 'MISSING'; }).length + ' / ' + d.ledger.length) +
      tile_(d.provisional ? 'NOT IN YET' : 'NOT FILED', String(missing)) +
      tile_(d.provisional ? 'OWED SO FAR' : 'OWED', fmt_(owed) + ' Birr') +
    '</tr></table>' + sisterLine_(d);

  if (brief) {
    html += '<div style="background:#f3f4f1;border-left:3px solid #0f5c54;padding:14px 16px;' +
            'margin-bottom:24px;font-size:14px;line-height:1.65;white-space:pre-wrap">' +
            esc_(brief.text) + '</div>';
  }
  /* the week's schedule, when the brief could not carry it (Week.js) */
  if (d.weekText && !d.weekInBrief) {
    html += '<div style="background:#f3f4f1;border-left:3px solid #0f5c54;padding:14px 16px;' +
            'margin-bottom:24px;font-size:13.5px;line-height:1.6;white-space:pre-wrap">' +
            esc_(d.weekText) + '</div>';
  }

  if (decide) {
    html += '<h3 style="font-size:14px;margin:0 0 6px;color:#8f3020;letter-spacing:.02em">' +
            'What to decide</h3>' +
            '<div style="background:#f8eae6;border-left:3px solid #8f3020;padding:14px 16px;' +
            'margin-bottom:26px;font-size:13.5px;line-height:1.65;white-space:pre-wrap">' +
            esc_(decide.text) + '</div>';
  }

  /* what he asked for and has not had — listed in code, so it is complete */
  if (ins.overdue.length) {
    html += '<h3 style="font-size:14px;margin:0 0 6px;color:#8f3020">Your instructions, past their date</h3>' +
            '<table width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;margin-bottom:24px">';
    ins.overdue.forEach(function (i) {
      html += '<tr><td style="padding:6px 8px;border-bottom:1px solid #e4e7e3;width:30%"><b>' +
              esc_(i.who) + '</b></td><td style="padding:6px 8px;border-bottom:1px solid #e4e7e3">' +
              esc_(i.what) + '</td><td style="padding:6px 8px;border-bottom:1px solid #e4e7e3;' +
              'white-space:nowrap;color:#8f3020;font-family:monospace">' +
              (i.days_over ? i.days_over + (i.days_over === 1 ? ' day' : ' days') + ' over' : 'due today') +
              '</td></tr>';
    });
    html += '</table>';
  }

  rest.forEach(function (r) {
    html += '<h3 style="font-size:13.5px;margin:20px 0 4px;color:#0f5c54">' + esc_(r.en) + '</h3>' +
            '<div style="font-size:13.5px;line-height:1.6;white-space:pre-wrap;color:#3a4442">' +
            esc_(r.text) + '</div>';
  });

  /* the ledger itself — every report that was not on time, and what it cost */
  var off = d.ledger.filter(function (l) { return l.status === 'LATE' || l.status === 'MISSING'; });
  if (off.length) {
    html += '<h3 style="font-size:13.5px;margin:26px 0 6px;color:#0f5c54">' +
            (d.provisional ? 'Not in yet, and late' : 'Late and missing') + '</h3>' +
            '<table width="100%" cellpadding="0" cellspacing="0" style="font-size:12.5px">';
    off.forEach(function (l) {
      html += '<tr><td style="padding:5px 8px;border-bottom:1px solid #e4e7e3">' + esc_(l.person) +
              '</td><td style="padding:5px 8px;border-bottom:1px solid #e4e7e3;color:#66716d">' +
              esc_(l.report) + '</td><td style="padding:5px 8px;border-bottom:1px solid #e4e7e3;' +
              'color:#8f3020">' + esc_(l.status) + '</td><td align="right" style="padding:5px 8px;' +
              'border-bottom:1px solid #e4e7e3;font-family:monospace">' +
              (l.amount ? fmt_(l.amount) : '—') + '</td></tr>';
    });
    html += '<tr><td colspan="3" style="padding:7px 8px;font-weight:bold">Total</td>' +
            '<td align="right" style="padding:7px 8px;font-family:monospace;font-weight:bold">' +
            fmt_(owed) + '</td></tr></table>';
  }

  /* weekly reports past their deadline and not in: not charged yet — they
     count, as late, until the week closes on Sunday at 9 PM */
  var waiting = d.ledger.filter(function (l) { return l.status === 'NOT IN YET'; })
    .map(function (l) { return { person: l.person, report: l.report, due: l.due }; })
    .concat(d.weekWaiting || []);
  if (waiting.length) {
    html += '<h3 style="font-size:13.5px;margin:22px 0 6px;color:#8a6d1f">Weekly reports not in yet</h3>' +
            '<p style="font-size:12px;color:#66716d;margin:0 0 6px">Not charged yet. Each still counts for ' +
            'this week, as late, until its week closes — Sunday 9 PM (Selam’s Monday summary: the end of ' +
            'Saturday); after that it is missing.</p>' +
            '<table width="100%" cellpadding="0" cellspacing="0" style="font-size:12.5px">';
    waiting.forEach(function (l) {
      html += '<tr><td style="padding:5px 8px;border-bottom:1px solid #e4e7e3">' + esc_(l.person) +
              '</td><td style="padding:5px 8px;border-bottom:1px solid #e4e7e3;color:#66716d">' +
              esc_(l.report) + '</td><td style="padding:5px 8px;border-bottom:1px solid #e4e7e3;' +
              'color:#66716d;white-space:nowrap">due ' + esc_(l.due) + '</td></tr>';
    });
    html += '</table>';
  }

  /* the rest of the rulebook, in two places: fines (with the warnings and
     suspensions that go with them), then bonuses */
  var shown = (d.ruleLines || []).filter(function (l) {
    return l.amount > 0 || l.wouldBe > 0 || l.kind === 'consequence';
  });
  [['Fines under the letters', function (l) { return l.kind !== 'bonus'; }],
   ['Bonuses under the letters', function (l) { return l.kind === 'bonus'; }]].forEach(function (part) {
    var rl = shown.filter(part[1]);
    if (!rl.length) return;
    html += '<h3 style="font-size:13.5px;margin:26px 0 6px;color:#0f5c54">' + part[0] + '</h3>' +
            '<table width="100%" cellpadding="0" cellspacing="0" style="font-size:12.5px">';
    rl.forEach(function (l) {
      var colour = l.kind === 'bonus' ? '#4a6b1f' : l.kind === 'penalty' ? '#8f3020' : '#8a6d1f';
      var fig = l.kind === 'consequence' ? '' :
                l.amount ? (l.kind === 'bonus' ? '+' : '−') + fmt_(l.amount) :
                '(' + (l.kind === 'bonus' ? '+' : '−') + fmt_(l.wouldBe) + ')';
      html += '<tr><td style="padding:5px 8px;border-bottom:1px solid #e4e7e3;vertical-align:top">' + esc_(l.name) +
              '</td><td style="padding:5px 8px;border-bottom:1px solid #e4e7e3;color:#3a4442">' + esc_(l.reportName) +
              '<div style="color:#66716d;font-size:11.5px">' + esc_(l.why) + '</div></td>' +
              '<td align="right" style="padding:5px 8px;border-bottom:1px solid #e4e7e3;font-family:monospace;' +
              'white-space:nowrap;vertical-align:top;color:' + colour + '">' + fig + '</td></tr>';
    });
    html += '</table>';
  });
  if (shown.some(function (l) { return !l.amount && l.wouldBe > 0; })) {
    html += '<p style="font-size:11.5px;color:#66716d;margin:6px 0 0">A figure in brackets is ' +
            'tracked but not counted: held for your decision, or under paper not yet signed.</p>';
  }
  if (d.ruleErrors && d.ruleErrors.length) {
    html += '<p style="font-size:12px;color:#8f3020;margin:10px 0 0">Rules that could not be judged: ' +
            esc_(d.ruleErrors.join('; ')) + '</p>';
  }

  html += '<p style="color:#66716d;font-size:11.5px;margin-top:28px;line-height:1.6">' +
          'Every figure these agents were given was calculated in code from the reports ' +
          'as filed, not by the model. What the model wrote is the reading, not the ' +
          'arithmetic. Penalty amounts come from each person’s signed letter, and a charge ' +
          'can be cancelled from your page with a reason. ' + esc_(brainLine_()) +
          (d.provisional ? ' This was a mid-day run: the day closes at midnight and the ' +
                           'charges are settled in the morning.' : ' ' + esc_(aiUseLine_(d.day))) +
          '</p></div>';

  MailApp.sendEmail({
    to: Session.getEffectiveUser().getEmail(),
    subject: 'Klever — ' + Utilities.formatDate(d.when, tz_(), 'EEE d MMM') +
             (d.provisional ? ' so far' : '') +
             (missing ? ' — ' + missing + ' not ' + (d.provisional ? 'in yet' : 'filed')
                      : ' — all filed') +
             (ins.overdue.length ? ' — ' + ins.overdue.length + ' instruction' +
                                   (ins.overdue.length > 1 ? 's' : '') + ' overdue' : ''),
    htmlBody: html
  });
}

/* a table cell, because mail clients drop flexbox */
function tile_(label, value) {
  return '<td width="33%" style="background:#f3f4f1;border:1px solid #e4e7e3;padding:10px 12px">' +
         '<div style="font-size:10px;letter-spacing:.12em;color:#66716d">' + label + '</div>' +
         '<div style="font-size:17px;margin-top:3px">' + esc_(value) + '</div></td>';
}

/* ------------------------------------------------------------------ *
 *  One-time setup                                                     *
 * ------------------------------------------------------------------ */

/* Sets the three Script Properties the ledger and the agents need.

   The values are passed in as arguments and are not written anywhere in this
   file, because this file lives in a public repository. The Gemini key spends
   money; it belongs in Script Properties and in Klever-Access-Codes.txt, and
   nowhere else.

   Run it once — from the editor, or remotely with:
     clasp run setKeys --params '["<gemini>","<firebase-web>","<ledger-pw>"]'

   Then setKeys can be forgotten about. Running it again just overwrites. */
function setKeys(geminiKey, firebaseWebKey, ledgerPassword) {
  var props = PropertiesService.getScriptProperties();
  if (geminiKey) props.setProperty('GEMINI_KEY', String(geminiKey));
  if (firebaseWebKey) props.setProperty('FIREBASE_WEB_KEY', String(firebaseWebKey));
  if (ledgerPassword) props.setProperty('LEDGER_PASSWORD', String(ledgerPassword));

  /* report what is set without ever printing a secret back */
  var have = props.getProperties();
  return ['GEMINI_KEY', 'FIREBASE_WEB_KEY', 'LEDGER_PASSWORD', 'GEMINI_MODEL', 'FIREBASE_PROJECT']
    .map(function (k) {
      var v = have[k];
      return k + ': ' + (v ? 'set (' + String(v).length + ' chars)' : 'NOT SET');
    }).join(String.fromCharCode(10));
}

/* What is configured, printing nothing secret. Safe to run any time. */
function checkKeys() {
  return setKeys(null, null, null);
}

/* ------------------------------------------------------------------ *
 *  Publishing the result, and the button                              *
 * ------------------------------------------------------------------ */

/* The email is a good place to read this once. It is a bad place to find it
   again three days later, and it is not on the phone of a man standing in the
   factory. So a run also writes its findings to Firestore, where the
   Chairman's own page reads them — and only his: the rules let nobody else
   near this collection, because it names people and what they owe. */
function publishAnalysis_(results, d) {
  try {
    /* a reading that did not come keeps the one this day already had, or
       says plainly that it did not come — never the error as the reading */
    var before = {};
    if (results.some(function (r) { return aiFailed_(r.text); })) {
      try {
        var prev = fsGet_('analysis/' + d.day);
        ((prev && prev.findings) || []).forEach(function (f) { if (f && f.id && !aiFailed_(f.text)) before[f.id] = f.text; });
      } catch (e) { before = {}; }
    }
    var textOf = function (r) {
      /* no key at all is said as it is: nothing will come until one is set */
      if (!aiFailed_(r.text) || /^\(No model key/.test(String(r.text))) return String(r.text || '');
      return before[r.id] || 'The model did not answer this time (' + String(r.text).replace(/^\(|\)$/g, '') + '). The figures were still worked out; it is asked again at the next run.';
    };
    fsPut_('analysis/' + d.day, {
      day: d.day,
      dayLabel: d.dayLabel,
      provisional: !!d.provisional,
      ranAt: new Date(),
      /* Klever's: a sister company's filings are not in its count (gather_) */
      filed: d.filed.filter(function (f) { return !(d.coOf && d.coOf[f.person]); }).length,
      due: d.ledger.length,
      owed: d.ledger.reduce(function (a, l) { return a + l.amount; }, 0),
      overdueInstructions: (d.instructions && d.instructions.overdue || []).length,
      model: brain_().label,
      modelNote: brain_().note,
      findings: results.map(function (r) {
        return { id: r.id, en: r.en, am: r.am, text: textOf(r),
                 kind: r.id === 'brief' ? 'brief' : (r.decision ? 'decision' : 'finding') };
      })
    });
  } catch (e) {
    /* the email still goes; a failed publish must not lose it */
    Logger.log('Could not publish to Firestore: %s', e.message);
  }
}

/* The Chairman presses "Analyse now" on his page, which writes one document.
   This runs every ten minutes, sees it, deletes it and does the run. It is
   deleted first and on purpose: if the run then fails, it fails once rather
   than retrying every ten minutes for the rest of the day with a model that
   charges for each attempt. */
function watchForRunRequest() { watch_(1000); }

/* Moves of the day counting starts (LEDGER_START), each done once by the
   watch, each only ever later — a flag says it was done, so a later choice
   of his is never overridden, and a start already later is never moved back.
   - 3 Oct 2026: the Chairman restarted reporting; the fines of 1–2 October
     were cancelled and everything counts from Monday 5 October.
   - 5 Oct 2026, evening: the sign-in cards had not been handed out and
     nobody had filed, so the close at 06:44 would have charged all nineteen
     for Monday. Counting starts Tuesday 6 October; he names the day the cards
     go out, and it moves again to that.
   - 6 Oct 2026, evening: nobody had filed on Tuesday either (0 of 19 at
     17:40), and he said "so everyone will start tomorrow". Counting starts
     Wednesday 7 October — the day Ermiyas starts too. */
var STARTS_ = [
  { day: '2026-10-05', flag: 'RESTART_APPLIED', why: 'the restart of 3 Oct' },
  { day: '2026-10-06', flag: 'START_MOVED_2026_10_06', why: 'cards not handed out on Mon 5 Oct' },
  { day: '2026-10-07', flag: 'START_MOVED_2026_10_07', why: 'nobody filed on Tue 6 Oct; everyone starts Wed 7 Oct' }
];
var RESTART_START_ = STARTS_[0].day;
function startFromRestart_() {
  try {
    var props = PropertiesService.getScriptProperties();
    STARTS_.forEach(function (s) {
      if (props.getProperty(s.flag)) return;
      var now = prop_('LEDGER_START', '');
      if (!now || now < s.day) props.setProperty('LEDGER_START', s.day);
      props.setProperty(s.flag, new Date().toISOString());
      Logger.log('LEDGER_START %s -> %s (%s)', now || 'nothing', prop_('LEDGER_START', ''), s.why);
    });
  } catch (e) { Logger.log('restart start: %s', e.message); }
}

/* The Sheet, once, at the reset of 5 Oct 2026 evening — "reset everything,
   reporting starts tomorrow". Every row dated before the start comes off the
   report tabs and the ledger's own tabs (Penalty Ledger, Penalties, Daily
   Analysis), and the "ZZ TEST" tabs of 15 Sep go. A copy of the whole Sheet
   was saved to Drive first ("Klever Reports — copy before the reset of
   5 Oct 2026"). Firestore was reset the same evening, from a backup. */
var SHEET_RESETS_ = [{ before: '2026-10-06', flag: 'SHEET_RESET_2026_10_05' }];
function sheetReset_() {
  try {
    var props = PropertiesService.getScriptProperties();
    SHEET_RESETS_.forEach(function (z) {
      if (props.getProperty(z.flag)) return;
      var ss = SpreadsheetApp.getActiveSpreadsheet();
      var tabs = {};
      (loadSchedule_().reports || []).forEach(function (r) { tabs[String(r.en).substring(0, 90)] = true; });
      ['Penalty Ledger', 'Penalties', ANALYSIS_TAB_].forEach(function (t) { tabs[t] = true; });
      var rows = 0, gone = [];
      ss.getSheets().forEach(function (sh) {
        var name = sh.getName();
        if (/^ZZ TEST/.test(name)) { ss.deleteSheet(sh); gone.push(name); return; }
        if (tabs[name]) rows += dropRowsBefore_(sh, z.before);
      });
      props.setProperty(z.flag, new Date().toISOString() + ' — ' + rows + ' rows, ' + gone.length + ' tabs');
      Logger.log('Sheet reset: %s rows before %s, tabs %s', rows, z.before, gone.join(', '));
    });
  } catch (e) { Logger.log('sheet reset: %s', e.message); }
}
/* Rows 2.. whose first column is a day before `before`, removed in runs from
   the bottom up so the row numbers above do not move. A tab left with only
   its header keeps one empty row: Sheets will not delete every row under a
   frozen header, and the next row filed lands in it. */
function dropRowsBefore_(sh, before) {
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var vals = sh.getRange(2, 1, last - 1, 1).getValues();
  var drop = vals.map(function (v) { var d = dayOfCell_(v[0]); return !!d && d < before; });
  var n = drop.filter(Boolean).length;
  if (!n) return 0;
  if (n === vals.length) {
    sh.getRange(2, 1, last - 1, Math.max(1, sh.getLastColumn())).clearContent();
    if (last > 2) sh.deleteRows(3, last - 2);
    return n;
  }
  for (var i = drop.length - 1; i >= 0; i--) {
    if (!drop[i]) continue;
    var j = i;
    while (j > 0 && drop[j - 1]) j--;
    sh.deleteRows(j + 2, i - j + 1);
    i = j;
  }
  return n;
}
/* the day of a Sheet cell: a date the Sheet made of "Sent at", or a
   yyyy-mm-dd at the start of the text ("2026-10-05 (so far)") */
function dayOfCell_(v) {
  if (v && typeof v.getTime === 'function') return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd');
  var m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v == null ? '' : v));
  return m ? m[1] : '';
}

/* A report has just arrived (Code.js doPost, the moment Send is pressed):
   have the agents read the day about a minute from now, instead of at the
   next ten-minute look. The reading cannot run inside doPost — the phone is
   waiting for its answer, and sixteen readings take half a minute — so a
   one-off trigger runs it straight after. One is ever pending: reports that
   arrive together are read together, and the ten-minute watch still catches
   anything this misses. Nothing here may cost the report its row, so every
   failure is swallowed. */
function readSoon_() {
  try {
    /* its own lock, not the reading's: a report that lands while a reading
       is running must still be able to book the next one */
    var lock = LockService.getUserLock();
    if (!lock.tryLock(3000)) return;
    try {
      var pending = ScriptApp.getProjectTriggers().some(function (t) {
        return t.getHandlerFunction() === 'readNow';
      });
      if (!pending) ScriptApp.newTrigger('readNow').timeBased().after(5 * 1000).create();
    } finally {
      lock.releaseLock();
    }
  } catch (e) {
    Logger.log('readSoon: %s', e.message);
  }
}
/* the one-off trigger: take itself off the list, then read what is new. It
   waits up to two minutes for a reading already running to finish, so a
   report that arrived during that reading is not left to the ten-minute watch. */
function readNow() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'readNow') ScriptApp.deleteTrigger(t);
  });
  watch_(120000);
}

function watch_(waitMs) {
  /* one at a time: a reading that outlasts ten minutes must not have a
     second one started on top of it */
  var lock = null;
  if (typeof LockService !== 'undefined') {
    lock = LockService.getScriptLock();
    if (!lock.tryLock(waitMs)) return;
  }
  try {
    /* the restart of 3 Oct 2026: reporting counts from Monday 5 October */
    startFromRestart_();
    /* and the Sheet, once (the reset of 5 Oct 2026) */
    sheetReset_();
    /* and the leads and jobs, once, from every report since counting began */
    try { registerBackfill_(); } catch (e) { Logger.log('register backfill: %s', e.message); }
    /* a question of his still waiting — the post from his page never came */
    answerWaiting_();
    /* and an order of his, for the AI to find who does it (Orders.js) */
    planWaiting_();
    /* a report the Sheet got and the database did not: filed from the Sheet's
       copy (Mirror.js) — before anything below reads the day */
    try { mirrorWatch_(); } catch (e) { Logger.log('mirror: %s', e.message); }
    /* yesterday, if the morning run did not close it — before the team's
       list, which reads it; a look that closed a day does nothing more */
    try { if (closeMissed_()) return; } catch (e) { Logger.log('close missed: %s', e.message); return; }
    /* the week's summary, owed since the week closed: written in this look
       and nothing else, so it has the run's six minutes to itself (Agent.js) */
    try { if (weekPackIfOwed_()) return; } catch (e) { Logger.log('week summary: %s', e.message); return; }
    /* a working morning: the AI's list of what each person should do
       today, drafted for him to check and send (Team.js) */
    var planned = false;
    try { planned = teamPlanIfDue_(); } catch (e) { Logger.log('team plan: %s', e.message); }
    /* a finished piece photographed in the QC room, checked by the AI (Vision.js) */
    try { visionWatch_(); } catch (e) { Logger.log('vision: %s', e.message); }
    /* the site photos sent from reports, to his WhatsApp (Wa.js) */
    try { waPhotoWatch_(); } catch (e) { Logger.log('wa photos: %s', e.message); }
    /* refused office scans from an address since said to be Klever's WiFi: counted (Attend.js) */
    try { attendFailWatch_(); } catch (e) { Logger.log('attend fails: %s', e.message); }
    /* and an instruction of his that has not reached its person's phone (Push.js) */
    notifyWaiting_();
    /* a report that keeps not coming: its person's phones ring at its `remind` time (Push.js) */
    try { remindWatch_(); } catch (e) { Logger.log('remind: %s', e.message); }
    /* a day whose collections she was asked to fix: closed when her fix is in (Money.js) */
    try { moneyWatch_(); } catch (e) { Logger.log('money watch: %s', e.message); }
    /* a day a filing was moved into or out of, closed before the move: closed again (Moves.js) */
    try { movesWatch_(); } catch (e) { Logger.log('moves watch: %s', e.message); }
    /* a day of payments still waiting on Selam: her answers reach it (Receipts.js) */
    try { rcptWatch_(); } catch (e) { Logger.log('receipts watch: %s', e.message); }
    /* the money on each job: once an hour, so a new day moves the plan on (JobMoney.js) */
    try { jobMoneyWatch_(); } catch (e) { Logger.log('job money watch: %s', e.message); }
    try { codesRereadWatch_(); } catch (e) { Logger.log('codes reread: %s', e.message); }
    /* Rovestone's reports since 21 Oct, read once into the job tables (Register.js) */
    try { registerRvWatch_(); } catch (e) { Logger.log('register rv: %s', e.message); }
    /* the Chairman's cash flow: once a day, and after a report or a balance it reads (CashFlow.js) */
    try { cashFlowWatch_(); } catch (e) { Logger.log('cash flow watch: %s', e.message); }
    /* the payroll: this month so far, last month final from the 6th, and
       Selam told of a month the Chairman approved (Payroll.js) */
    try { payrollWatch_(); } catch (e) { Logger.log('payroll watch: %s', e.message); }
    /* Sunday: the weekly reports, made from the dailies, if the morning did
       not make them; again at 8 PM for a daily corrected since (Weekly.js) */
    try { weeklyIfDue_('watch:'); } catch (e) { Logger.log('weekly reports: %s', e.message); }
    /* the bot's leads, if the morning has not read them today (Botfeed.js) */
    try { botFeedIfDue_('watch'); } catch (e) { Logger.log('bot feed: %s', e.message); }
    /* Sunday after 9 PM: the week is over — settle it, send its summary */
    weekEndFromWatch_();
    var token = fsToken_();
    var res = UrlFetchApp.fetch(fsBase_() + '/documents/control/run', {
      headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true
    });
    if (res.getResponseCode() === 200) {
      UrlFetchApp.fetch(fsBase_() + '/documents/control/run', {
        method: 'delete', headers: { Authorization: 'Bearer ' + token },
        muteHttpExceptions: true
      });
      Logger.log('Run requested from the Chairman’s page — running now.');
      /* the reports not yet handled get their register lines, money check
         and alerts first — skipped here, they were never done (the bug
         hunt, 15 Oct 2026); this reading then covers everything filed */
      runIfNew_({ noRead: true });
      markSeen_(new Date());
      PropertiesService.getScriptProperties().deleteProperty('READ_PENDING');
      ran_('reading', function () { runAgents(); return { note: 'asked for from his page' }; });
      return;
    }
    if (res.getResponseCode() !== 404) {            /* 404: nobody asked */
      Logger.log('control/run unreadable: HTTP %s', res.getResponseCode());
    }
    var read = runIfNew_();
    /* the morning's slower chores, one a look, in a look that read nothing
       and drafted no list — a new report is never kept waiting for them */
    if (!read && !planned) {
      try { morningChores_(); } catch (e) { Logger.log('morning chores: %s', e.message); }
    }
  } finally {
    if (lock) lock.releaseLock();
  }
}

/* Every time something new is filed, the agents read the day again.

   The morning run reads yesterday, closed. This one reads today so far, and
   it runs whenever a report has arrived since the last reading — checked in
   the same ten-minute look as the Chairman's button, so a report is read
   within ten minutes of arriving, and ten reports that land in the same ten
   minutes are read once, together. Nothing is charged (the day is not
   closed) and nothing is emailed: each report already emails him as it
   arrives (Code.js), and the reading goes to his page, marked "today so
   far". A quiet day costs one Firestore query every ten minutes and no
   model call at all.

   The newest filing already read is kept in Script Property AUTO_SEEN, and
   moved on before the run starts — so a reading that fails is not retried
   every ten minutes on the same report, paying the model each time. */
function markSeen_(when) {
  PropertiesService.getScriptProperties().setProperty('AUTO_SEEN', when.toISOString());
}
/* The new-report steps take every report since the last look — also one
   filed in the minute before midnight, which the first look after midnight
   used to skip (from the start of today), losing its register lines, money
   check and alerts (the bug hunt, 15 Oct 2026). Never more than 36 hours
   back. The reading itself runs at most every 30 minutes (READ_PENDING):
   a full reading for every report could use up the 90 minutes a day of
   trigger time at full filing. */
var QUIET_READ_EVERY_MS_ = 30 * 60 * 1000;
function runIfNew_(opt) {
  opt = opt || {};
  var today = todayAddis_();
  var props = PropertiesService.getScriptProperties();
  var from = dayStart_(today);
  var seen = prop_('AUTO_SEEN', '');
  var floor = new Date(new Date().getTime() - 36 * 3600 * 1000);
  if (seen && new Date(seen).getTime() > floor.getTime()) from = new Date(seen);
  var fresh;
  try { fresh = fsQuery_('reports', [['at', 'GREATER_THAN', from]], 'at'); }
  catch (e) { Logger.log('new-report check failed: %s', e.message); return false; }
  if (!fresh.length) return opt.noRead ? false : readIfDue_();
  markSeen_(fresh[fresh.length - 1].at);
  /* the alerts that cannot wait for the morning: a lead not called, a
     delivery rejected, a new complaint (Owners.js) */
  try { realtimeAlerts_(fresh, loadSchedule_()); } catch (e) { Logger.log('alerts: %s', e.message); }
  /* Elyas's or Ephrata's plan for tomorrow in: the route, drafted now (Route.js) */
  try { routeRealtime_(fresh); } catch (e) { Logger.log('route: %s', e.message); }
  /* Getachew's report in: a supplier credit it says is paid has its
     reminders closed now, not tomorrow morning, and his credit list is
     made again for his next report (Credit.js) */
  if (fresh.some(function (f) { return f.report === 'getachew-daily'; })) {
    try { creditAfter_(today); } catch (e) { Logger.log('credit settle: %s', e.message); }
  }
  /* every lead and job they name, into his tables (Register.js) */
  try { registerUpdate_(fresh); } catch (e) { Logger.log('register: %s', e.message); }
  /* Ephrata's collections against the salespeople's: a difference goes to her phone now (Money.js) */
  try { moneyAfter_(fresh); } catch (e) { Logger.log('money: %s', e.message); }
  /* each payment a salesperson lists, with its receipt number: to Selam to confirm (Receipts.js) */
  try { rcptAfter_(fresh); } catch (e) { Logger.log('receipts: %s', e.message); }
  /* a plan, a contract, a material cost or a day's m² in: the money on each job again (JobMoney.js) */
  try { jobMoneyAfter_(fresh); } catch (e) { Logger.log('job money: %s', e.message); }
  try { cashFlowAfter_(fresh); } catch (e) { Logger.log('cash flow: %s', e.message); }
  if (opt.noRead) return true;
  Logger.log('%s new report(s) since %s.', fresh.length, from.toISOString());
  /* added up until the reading runs: a later look's count replaced the earlier one */
  if (fresh.some(function (f) { return dayOf_(f.at) === today; })) {
    props.setProperty('READ_PENDING', String(Number(props.getProperty('READ_PENDING') || 0) + fresh.length));
  }
  readIfDue_();
  return true;
}
/* today read again, when reports came and the last reading is half an hour old */
function readIfDue_() {
  var props = PropertiesService.getScriptProperties();
  var pending = props.getProperty('READ_PENDING');
  if (!pending) return false;
  var last = Number(props.getProperty('QUIET_READ_AT') || 0), now = new Date().getTime();
  if (now - last < QUIET_READ_EVERY_MS_) return false;
  props.deleteProperty('READ_PENDING');
  props.setProperty('QUIET_READ_AT', String(now));
  Logger.log('reading today again (%s new report(s))', pending);
  ran_('reading', function () {
    runAgents({ quiet: true });
    return { note: pending + ' new report' + (pending === '1' ? '' : 's') };
  });
  return true;
}
