/* Messick Marketing chat box. Talks to the public Mo only (claude-memory/tools/site-chat). */
(function () {
  var AGENT = 'agent_9001mb3t62d3fmv8243y6w8jc4d8';
  var GREETING = "Hi, I'm Mo, Messick Marketing's AI assistant. Ask me about our work, or leave a message for Morgan.";
  var ws, ready = false, queue = [], log = [], timer;
  var host = document.createElement('div'); host.setAttribute('data-clarity-mask', 'true'); document.body.appendChild(host);
  var root = host.attachShadow({ mode: 'open' });
  root.innerHTML = '<style>' +
    ':host{all:initial}*{box-sizing:border-box;font-family:Roboto,"Helvetica Neue",Arial,sans-serif}' +
    'button{cursor:pointer;border:0}button:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid #5a9ab8;outline-offset:2px}' +
    '.open{position:fixed;right:20px;bottom:20px;z-index:9000;display:flex;align-items:center;gap:9px;background:#3a6b8a;color:#faf8f5;font-size:15px;font-weight:500;padding:13px 18px;border-radius:3px;box-shadow:0 4px 18px rgba(0,0,0,.28)}.open:hover{background:#315c76}' +
    '.box{position:fixed;right:20px;bottom:20px;z-index:9001;width:360px;height:500px;max-height:calc(100dvh - 40px);display:flex;flex-direction:column;background:#faf8f5;border:1px solid #e2dfd9;border-radius:4px;overflow:hidden;box-shadow:0 10px 36px rgba(0,0,0,.3)}' +
    '[hidden]{display:none!important}.head{background:#111;color:#faf8f5;padding:14px 16px;display:flex;justify-content:space-between;align-items:center}.head b{font-size:16px;font-weight:500}.head span{display:block;font-size:12.5px;color:#b8b0a9;margin-top:2px}.x{background:none;color:#faf8f5;font-size:24px;line-height:1;width:40px;height:40px;margin:-6px -10px -6px 0}' +
    '.log{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:10px}.m{max-width:85%;padding:10px 13px;border-radius:4px;font-size:15px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}.mo{background:#f0eeeb;color:#111;align-self:flex-start}.me{background:#3a6b8a;color:#faf8f5;align-self:flex-end}.m a{color:#2f5a76}.wait{color:#6b6560;font-size:14px}' +
    'form{display:flex;gap:8px;padding:12px 12px 8px;border-top:1px solid #e2dfd9}input{flex:1;min-width:0;font-size:16px;padding:10px 12px;border:1px solid #cfcac3;border-radius:3px;background:#fff;color:#111}.send{background:#3a6b8a;color:#faf8f5;font-size:15px;font-weight:500;padding:0 16px;border-radius:3px}' +
    '.note{font-size:12px;line-height:1.45;color:#6b6560;padding:0 14px 12px}.note a{color:#2f5a76}' +
    '@media(max-width:480px){.box{right:0;left:0;bottom:0;width:100%;height:82dvh;max-height:none;border-radius:6px 6px 0 0}.open{right:14px;bottom:14px}}' +
    '</style><button class="open" aria-haspopup="dialog"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M4 4h16v12H9l-5 4z"/></svg>Ask Mo</button>' +
    '<div class="box" role="dialog" aria-label="Chat with Mo" hidden><div class="head"><div><b>Mo</b><span>AI assistant for Messick Marketing</span></div><button class="x" aria-label="Close chat">&times;</button></div>' +
    '<div class="log" aria-live="polite"></div><form><input aria-label="Your message" placeholder="Type a question" maxlength="600" autocomplete="off"><button class="send">Send</button></form>' +
    '<div class="note">Chats are saved so Morgan can follow up. Please don\'t share health details. <a href="https://messickmarketing.com/privacy" target="_blank" rel="noopener">Privacy</a></div></div>';
  var $ = function (s) { return root.querySelector(s); }, box = $('.box'), open = $('.open'), out = $('.log'), input = $('input');
  function add(text, who) {
    var d = document.createElement('div'); d.className = 'm ' + who;
    if (who === 'mo') text = text.replace(/\s*[\u2014\u2013]\s*/g, ', ').replace(/\*\*/g, '');
    // only our own pages and the booking page become links; everything else stays plain text
    text.split(/(https:\/\/(?:messickmarketing\.com|calendly\.com\/morgan-messickmarketing)(?:\/[\w\/-]*)?|morgan@messickmarketing\.com)/).forEach(function (part, i) {
      if (i % 2 && who === 'mo') { var a = document.createElement('a'); a.textContent = part.replace('https://', ''); a.href = part.indexOf('@') > 0 ? 'mailto:' + part : part; a.target = '_blank'; a.rel = 'noopener'; d.appendChild(a); }
      else d.appendChild(document.createTextNode(part));
    });
    out.appendChild(d); out.scrollTop = out.scrollHeight; return d;
  }
  function waiting(on) { var w = $('.wait'); if (w) w.remove(); clearTimeout(timer); if (on) { w = document.createElement('div'); w.className = 'wait'; w.textContent = 'Mo is typing...'; out.appendChild(w); out.scrollTop = out.scrollHeight; timer = setTimeout(fail, 25000); } }
  function fail() { waiting(false); queue = []; var s = ws; ws = null; ready = false; if (s) s.close(); add("Sorry, I can't answer right now. You can email morgan@messickmarketing.com and Morgan will get back to you.", 'mo'); }
  function send(o) { ws.send(JSON.stringify(o)); }
  function connect() { // opens only when someone sends a message, so page views cost nothing
    var s = ws = new WebSocket('wss://api.elevenlabs.io/v1/convai/conversation?agent_id=' + AGENT);
    s.onopen = function () { send({ type: 'conversation_initiation_client_data' }); };
    s.onmessage = function (e) {
      if (s !== ws) return; var m = JSON.parse(e.data);
      if (m.type === 'ping') send({ type: 'pong', event_id: m.ping_event.event_id });
      else if (m.type === 'conversation_initiation_metadata') {
        ready = true; var before = log.slice(0, -queue.length);
        if (before.length) send({ type: 'contextual_update', text: 'Earlier in this same chat:\n' + before.join('\n').slice(-3000) });
        queue.forEach(function (t) { send({ type: 'user_message', text: t }); }); queue = [];
      } else if (m.type === 'agent_response') { var t = (m.agent_response_event.agent_response || '').trim(); if (t) { waiting(false); add(t, 'mo'); log.push('Mo: ' + t); } }
    };
    s.onclose = function () { if (s !== ws) return; ws = null; ready = false; if ($('.wait')) fail(); };
  }
  open.onclick = function () { box.hidden = false; open.hidden = true; if (!out.children.length) add(GREETING, 'mo'); input.focus(); };
  function close() { box.hidden = true; open.hidden = false; open.focus(); }
  $('.x').onclick = close; box.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
  $('form').onsubmit = function (e) { e.preventDefault(); var t = input.value.trim(); if (!t) return; input.value = ''; add(t, 'me'); log.push('Visitor: ' + t); waiting(true); if (ready) send({ type: 'user_message', text: t }); else { queue.push(t); if (!ws) connect(); } };
})();
