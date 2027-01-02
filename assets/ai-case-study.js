/* AI visibility case study.
   Reads the dated entries already on the page (h2 ids like jan-01-2027), folds each into a row,
   sorts newest first and fills "Latest results" from the newest one. A new entry can be added
   anywhere in the article in the usual format; nothing else on the page needs editing. */
(function () {
  var body = document.querySelector('.post-body .inner'), log = document.getElementById('daily-log'), latest = document.getElementById('latest-results');
  if (!body || !log || !latest) return;
  var MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  var LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var ID = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*-(\d{1,2})-(\d{4})$/;
  var CH = [['ChatGPT', 'ChatGPT'], ['Gemini', 'Gemini'], ['Web', 'Web search']];
  var TOPIC = ['Outpatient IR marketing', 'Best IR marketing agencies', 'Vein practice patient education', 'Vein clinic referrals', 'Interventional cardiology marketing', 'Marketing for cardiologists', 'Specialty content and AI search', 'Healthcare social media management', 'AI search visibility services', 'Marketing an OBL'];

  function flat(s) { var p; s = s.replace(/\s+/g, ' '); do { p = s; s = s.replace(/\([^()]*\)/g, ''); } while (s !== p); return s; }

  // 1. Fold any loose entry into a row.
  [].slice.call(body.querySelectorAll('h2[id]')).forEach(function (h) {
    if (!ID.test(h.id) || h.closest('summary')) return;
    var d = document.createElement('details'), s = document.createElement('summary'), c = document.createElement('div'), n = h.nextSibling, next;
    d.className = 'day'; c.className = 'day-body';
    while (n && !(n.nodeType === 1 && (n.tagName === 'H2' || n.matches('details.day,#daily-log')))) { next = n.nextSibling; c.appendChild(n); n = next; }
    s.appendChild(h); d.appendChild(s); d.appendChild(c); log.appendChild(d);
  });

  // 2. Read the numbers out of each row.
  function read(d) {
    var m = d.querySelector('summary h2').id.match(ID), c = d.querySelector('.day-body'), mo = MON.indexOf(m[1]);
    var day = { el: d, t: Date.UTC(+m[3], mo, +m[2]), short: LONG[mo].slice(0, 3) + ' ' + +m[2], long: LONG[mo] + ' ' + +m[2] + ', ' + m[3], n: {}, q: [] };
    var fixed = d.getAttribute('data-counts'), head = '';
    [].some.call(c.children, function (k) { if (k.tagName === 'DETAILS') return true; head += ' ' + k.textContent; });
    head = flat(head);
    [].forEach.call(c.querySelectorAll('details ol > li'), function (li) {
      var t = li.textContent.replace(/\s+/g, ' '), r = {};
      CH.forEach(function (x) {
        var a = t.match(new RegExp('\\b' + x[0] + ':\\s*(?:(?:Messick )?#?(\\d+)|(absent))', 'i'));
        r[x[0]] = a ? (a[1] ? +a[1] : 0) : null;
      });
      day.q.push(r);
    });
    CH.forEach(function (x, i) {
      var k = x[0], a = head.match(new RegExp('\\b' + k + '(?: search)?:?\\s*(\\d+)/(\\d+) first, (\\d+)/\\d+ top three, (\\d+)/\\d+ included'));
      if (fixed) { a = fixed.split(';')[i].split(','); day.n[k] = { first: +a[0], top: +a[1], inc: +a[2], of: 10 }; }
      else day.n[k] = a ? { first: +a[1], of: +a[2], top: +a[3], inc: +a[4] } : null;
    });
    return day;
  }
  var days = [].map.call(log.querySelectorAll('details.day'), read).sort(function (a, b) { return b.t - a.t; });
  if (!days.length) return;

  // 3. Newest first, with the counts on each row.
  days.forEach(function (d) {
    var s = d.el.querySelector('summary'), old = s.querySelector('.day-nums'), x = document.createElement('span');
    if (old) old.remove();
    s.querySelector('h2').textContent = d.long;
    x.className = 'day-nums';
    x.innerHTML = CH.map(function (c) { var v = d.n[c[0]]; return '<span><i>' + c[1] + ' </i>' + (v ? v.inc + '/' + v.of : 'n/a') + '</span>'; }).join(' ');
    s.appendChild(x); log.appendChild(d.el);
  });

  // 4. Latest results, from the newest row that has numbers.
  var now = days.filter(function (d) { return d.n.Web || d.n.ChatGPT || d.n.Gemini; })[0], one = days[days.length - 1];
  if (!now) return;
  function list(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  var score = CH.filter(function (c) { return now.n[c[0]]; }).map(function (c) { var v = now.n[c[0]]; return c[1] + ' <strong>' + v.inc + ' of ' + v.of + '</strong>'; });
  var out = CH.filter(function (c) { return !now.n[c[0]]; }).map(function (c) { return c[1]; });
  var wins = [], gone = [];
  if (now.q.length === TOPIC.length) now.q.forEach(function (r, i) {
    if (r.ChatGPT === 1 && r.Gemini === 1) wins.push(TOPIC[i]);
    if (CH.every(function (c) { return r[c[0]] === 0; })) gone.push(i);
  });
  var li = ['<li><strong>What this is:</strong> we keep asking the same ten questions without saying our name, then see who brings us up.</li>',
    '<li><strong>The score:</strong> ' + list(score) + '.' + (out.length ? ' ' + list(out) + ' ' + (out.length > 1 ? 'were' : 'was') + ' not available that day, so no score.' : '') + '</li>'];
  if (wins.length) li.push('<li><strong>Showing off:</strong> first pick in both ChatGPT and Gemini for ' + list(wins) + '.</li>');
  if (gone.length) li.push('<li><strong>Still ghosting us:</strong> ' + list(gone.map(function (i) { return TOPIC[i]; })) + '.' + (gone.indexOf(8) > -1 ? ' Yes, one of those is AI search visibility. We see the irony. We are working on it.' : '') + '</li>');
  var cards = CH.map(function (c) {
    var v = now.n[c[0]], b = one.n[c[0]], last;
    if (!v) { last = days.filter(function (d) { return d.n[c[0]]; })[0]; return '<div class="study-stat"><h3>' + c[1] + '</h3><b>n/a</b><p>Unavailable' + (last ? '. Last score: ' + last.n[c[0]].inc + '/' + last.n[c[0]].of + ' on ' + last.short : '') + '</p></div>'; }
    return '<div class="study-stat"><h3>' + c[1] + '</h3><b>' + v.inc + '/' + v.of + '</b><p>First in ' + v.first + ', top three in ' + v.top + '</p>' + (b && one !== now ? '<p class="was">' + one.short + ': ' + b.inc + '/' + b.of + '</p>' : '') + '</div>';
  }).join('');
  function cell(v, e) { var td = '<td data-engine="' + e + '">'; return v === null || v === undefined ? td + 'n/a</td>' : v ? td + '<span class="pos' + (v === 1 ? ' top' : '') + '">#' + v + '</span></td>' : td + '<span class="no">Not named</span></td>'; }
  var grid = now.q.length !== TOPIC.length ? '' : '<h3>Where we showed up</h3><table class="study-table grid"><thead><tr><th scope="col">Question about</th>' + CH.map(function (c) { return '<th scope="col">' + c[1].replace(' search', '') + '</th>'; }).join('') + '</tr></thead><tbody>' +
    now.q.map(function (r, i) { return '<tr><td>' + TOPIC[i] + '</td>' + CH.map(function (c) { return cell(r[c[0]], c[0]); }).join('') + '</tr>'; }).join('') + '</tbody></table>';
  latest.innerHTML = '<h2>Latest results: ' + now.long + '</h2><div class="tldr"><h3>TL;DR</h3><ul>' + li.join('') + '</ul></div>' +
    '<p class="cards-label">Answers that included Messick Marketing</p><div class="study-summary">' + cards + '</div>' + grid +
    '<p class="study-note">One day, ten questions. Results move with time, place and platform. Open any day below for exact questions and sources.</p>';

  // 5. Links straight to a day open it.
  function openHash() { var h = ID.test(location.hash.slice(1)) && document.getElementById(location.hash.slice(1)); if (h && h.closest('details')) { h.closest('details').open = true; h.scrollIntoView(); } }
  openHash(); window.addEventListener('hashchange', openHash);
})();
