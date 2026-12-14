// POST /checkup  {business, location, email, name?, quiz_score?, quiz_answers?, botcheck?}
// 1. Upserts the subscriber in MailerLite (company, city, name, gbp_status=received)
//    and adds them to the GBP Checkup Requests group, or to AI Visibility Requests
//    when quiz_answers starts with "offer: AI" (the /ai-visibility page).
// 2. Texts Morgan on Telegram so she knows a request came in.
// Either step failing still returns ok if the other worked; the page also
// sends a Web3Forms email as a backup.

const ALLOWED = ['https://messickmarketing.com', 'https://www.messickmarketing.com'];

function cors(origin) {
  return {
    'Access-Control-Allow-Origin': ALLOWED.includes(origin) ? origin : ALLOWED[0],
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}

const clean = (v, max) => String(v || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const h = cors(origin);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/r\/([a-z0-9-]+\.(png|pdf))$/);
    if (req.method === 'GET' && m) {
      const { value: body, metadata } = await env.GBP_REPORTS.getWithMetadata(m[1], 'arrayBuffer');
      if (!body) return new Response('Not found', { status: 404 });
      // AI visibility reports carry their own download name; GBP checkups keep the standard one.
      const file = (metadata?.filename || 'google-business-profile-checkup') + '.' + m[2];
      return new Response(body, { headers: {
        'Content-Type': m[2] === 'pdf' ? 'application/pdf' : 'image/png',
        'Content-Disposition': `inline; filename="${file.replace(/[^\x20-\x7e]|["\\]/g, '')}"; filename*=UTF-8''${encodeURIComponent(file).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`,
        'Cache-Control': 'public, max-age=86400',
        'X-Robots-Tag': 'noindex, nofollow',
      } });
    }
    if (req.method !== 'POST' || url.pathname !== '/checkup') {
      return new Response('Not found', { status: 404, headers: h });
    }
    const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...h, 'Content-Type': 'application/json' } });

    let d;
    try { d = await req.json(); } catch { return json({ ok: false, error: 'bad json' }, 400); }
    if (d.botcheck) return json({ ok: true }); // honeypot: pretend success

    const business = clean(d.business, 200);
    const location = clean(d.location, 200);
    const email = clean(d.email, 200).toLowerCase();
    const name = clean(d.name, 100);
    const quizScore = clean(d.quiz_score, 40);
    const quizAnswers = clean(d.quiz_answers, 300);
    if (!business || !location || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return json({ ok: false, error: 'missing fields' }, 400);
    }
    const test = d.test === true;
    const ai = quizAnswers.startsWith('offer: AI'); // from /ai-visibility; everything else is /smallbiz

    let ml = false, tg = false;
    try {
      const r = await fetch('https://connect.mailerlite.com/api/subscribers', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + env.ML_TOKEN, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          email,
          fields: { company: business, city: location, ...(name ? { name } : {}), ...(quizScore ? { gbp_quiz_score: quizScore } : {}), ...(quizAnswers ? { gbp_quiz_answers: quizAnswers } : {}), gbp_status: 'received' },
          groups: [ai ? '206855978960815425' : env.ML_GROUP],
        }),
      });
      ml = r.ok;
      if (!r.ok) console.log('mailerlite', r.status, await r.text());
    } catch (e) { console.log('mailerlite error', e.message); }

    try {
      const text =
        (test ? 'TEST. ' : '') +
        (ai ? 'New free AI visibility check request (messickmarketing.com/ai-visibility)' : 'New free GBP checkup request (messickmarketing.com/smallbiz)') + '\n\n' +
        'Business: ' + business + '\n' +
        'Location: ' + location + '\n' +
        'Email: ' + email + (name ? '\nName: ' + name : '') +
        (quizScore ? '\nQuiz: ' + quizScore + (quizAnswers ? ' (' + quizAnswers + ')' : '') : '') + '\n\n' +
        (ml ? 'Added to MailerLite group "Messick: ' + (ai ? 'AI Visibility' : 'GBP Checkup') + ' Requests".' : 'MailerLite add FAILED, the Web3Forms email has the details.') +
        '\nTo start the audit, tell Mo: audit ' + business;
      const r = await fetch('https://api.telegram.org/bot' + env.TG_TOKEN + '/sendMessage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: env.TG_CHAT, text, disable_web_page_preview: true }),
      });
      tg = r.ok;
      if (!r.ok) console.log('telegram', r.status, await r.text());
    } catch (e) { console.log('telegram error', e.message); }

    return json({ ok: ml || tg, ml, tg }, ml || tg ? 200 : 502);
  },
};
