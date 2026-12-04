// CubiPal control UI logic, shared by the Pal's own page and the desktop app.
// Shared file: edit it here (CubiPal/web/pal-ui) and run tools/build_web.py;
// the desktop app copies it with scripts/sync-pal-ui.sh.
//
// startPalUI(T, opt) fills in pal-ui.html (already in the document) and keeps
// it in step with the Pal. T is how it talks to the Pal:
//   T.get(path)        -> Promise<{status, json}>
//   T.post(path, form) -> Promise<{status, json}>   (form: {key: value})
// Both reject when the Pal can't be reached. On the Pal that's fetch(); in
// the desktop app it's a Tauri command that adds the app's pairing token.
// opt: {desktop, pollMs, onlineText(), onUnauthorized(), offlineText}
// Returns {show(pane), refresh(), stop()}.

export function startPalUI(T, opt) {
  opt = opt || {};
  var $ = function (id) { return document.getElementById('u_' + id); };
  var root = $('root');
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  root.querySelectorAll(opt.desktop ? '.pal-only' : '.app-only').forEach(function (e) { e.hidden = true; });

  // ---- sections ----
  var TABS = [
    ['home', 'Home', 'Status and quick actions', '#B9E4D0', '#1E6B52', '#2FA37A'],
    ['character', 'My Pal', 'Skin, personality, sounds, eyes', '#C9D8F5', '#2E5DA8', '#3E7BD6'],
    ['care', 'CubiCare', 'Food, fun, rest and love', '#FBE3B0', '#B8741A', '#E8A13A'],
    ['focus', 'Focus', 'Timer, meetings, breaks', '#D9D2F2', '#5B47A8', '#7A63CC'],
    ['sound', 'Sound and light', 'Volume, mouth light', '#F7D2E2', '#A8336A', '#D9558B'],
    ['friends', 'Friends', 'Other Pals nearby', '#CDEDF2', '#1F7A8A', '#2FA3B5'],
    ['routine', 'Routine', 'Bedtime, clock, awake', '#E4E1D6', '#6B6450', '#8C846B'],
    ['profiles', 'Profiles', 'Saved settings', '#E2E8EA', '#4A5A5F', '#6B7C82'],
    ['settings', 'Settings', 'WiFi, radar, updates', '#E2E8EA', '#33403F', '#55615F'],
  ];
  $('nav').innerHTML = TABS.map(function (t) {
    return '<button type="button" data-tab="' + t[0] + '"><svg width="24" height="24" viewBox="0 0 26 26" aria-hidden="true">' +
      '<path d="M13 2 24 8 13 14 2 8Z" fill="' + t[3] + '" stroke="#1D2A2E" stroke-width="1.5" stroke-linejoin="round"/>' +
      '<path d="M2 8 13 14 13 25 2 19Z" fill="' + t[4] + '" stroke="#1D2A2E" stroke-width="1.5" stroke-linejoin="round"/>' +
      '<path d="M24 8 13 14 13 25 24 19Z" fill="' + t[5] + '" stroke="#1D2A2E" stroke-width="1.5" stroke-linejoin="round"/></svg>' +
      '<span><b>' + t[1] + '</b><small>' + t[2] + '</small></span></button>';
  }).join('');
  function show(id) {
    if (!TABS.some(function (t) { return t[0] === id; })) id = 'home';
    root.querySelectorAll('[data-pane]').forEach(function (p) { p.hidden = p.dataset.pane !== id; });
    $('nav').querySelectorAll('button').forEach(function (b) { b.classList.toggle('sel', b.dataset.tab === id); });
    try { localStorage.setItem('pu_tab', id); } catch (e) { /* private window */ }
  }
  root.addEventListener('click', function (e) {
    var b = e.target.closest('[data-tab],[data-go]');
    if (b) { show(b.dataset.tab || b.dataset.go); if (b.dataset.go) window.scrollTo(0, 0); }
  });
  var first = 'home';
  try { first = (location.hash || '').slice(1) || localStorage.getItem('pu_tab') || 'home'; } catch (e) { /* ignore */ }
  show(first);

  // ---- pictures ----
  var SKIN_COLORS = { robot: '#2EC4A6', capybara: '#B08259', tiger: '#F0943A', puppy: '#1A1A1A', dragon: '#7B4FC9', dinosaur: '#7FB069', unicorn: '#F2C6E0' };
  var E = '#7ED3FF', K = '#0E1416', P = '#F08BB4';
  // Each eye design (by personality id), drawn on a 64 x 30 screen.
  var EYES = {
    energetic: ['Smiling, with a twinkle', '<rect x="8" y="5" width="18" height="18" rx="9" fill="' + E + '"/><rect x="38" y="5" width="18" height="18" rx="9" fill="' + E + '"/><circle cx="17" cy="30" r="9" fill="' + K + '"/><circle cx="47" cy="30" r="9" fill="' + K + '"/><path d="M3 5h6M6 2v6M55 5h6M58 2v6" stroke="#fff" stroke-width="1.5"/>'],
    guardian: ['Lens with a scan line', '<rect x="4" y="8" width="24" height="14" rx="3" fill="' + E + '"/><rect x="36" y="8" width="24" height="14" rx="3" fill="' + E + '"/><rect x="7" y="11" width="18" height="8" rx="2" fill="none" stroke="' + K + '" stroke-width="1.2"/><rect x="39" y="11" width="18" height="8" rx="2" fill="none" stroke="' + K + '" stroke-width="1.2"/><path d="M7 15h18M39 15h18" stroke="' + K + '" stroke-width="1.6"/>'],
    cuddly: ['Droopy lids, blush', '<rect x="6" y="4" width="22" height="20" rx="10" fill="' + E + '"/><rect x="36" y="4" width="22" height="20" rx="10" fill="' + E + '"/><path d="M4 2h26v3L4 10Z" fill="' + K + '"/><path d="M34 2h26v8L34 5Z" fill="' + K + '"/><ellipse cx="17" cy="27" rx="5" ry="1.8" fill="' + P + '"/><ellipse cx="47" cy="27" rx="5" ry="1.8" fill="' + P + '"/>'],
    silly: ['Wobbly pupils', '<circle cx="17" cy="15" r="11" fill="' + E + '"/><circle cx="47" cy="15" r="11" fill="' + E + '"/><circle cx="21" cy="19" r="4.5" fill="' + K + '"/><circle cx="43" cy="10" r="4.5" fill="' + K + '"/>'],
    chill: ['Relaxed, half closed', '<rect x="3" y="8" width="26" height="14" rx="5" fill="' + E + '"/><rect x="35" y="8" width="26" height="14" rx="5" fill="' + E + '"/><rect x="2" y="6" width="28" height="8" fill="' + K + '"/><rect x="34" y="6" width="28" height="8" fill="' + K + '"/><path d="M3 14.5h26M35 14.5h26" stroke="' + E + '" stroke-width="1.5"/>'],
    curious: ['One eye squints', '<rect x="9" y="3" width="16" height="24" rx="7" fill="' + E + '"/><rect x="39" y="12" width="16" height="9" rx="4" fill="' + E + '"/><path d="M37 9 57 6" stroke="' + E + '" stroke-width="2"/>'],
    shy: ['Small, with blush', '<circle cx="17" cy="12" r="7" fill="' + E + '"/><circle cx="47" cy="12" r="7" fill="' + E + '"/><path d="M10 26l3-4M15 26l3-4M20 26l3-4M41 26l3-4M46 26l3-4M51 26l3-4" stroke="' + P + '" stroke-width="1.6"/>'],
  };
  var SHUT = '<path d="M6 16h22M36 16h22" stroke="' + E + '" stroke-width="3" stroke-linecap="round"/>';
  function eyeSvg(id, h) { return '<svg viewBox="0 0 64 30" width="' + (h * 64 / 30) + '" height="' + h + '" aria-hidden="true">' + (id === 'shut' ? SHUT : (EYES[id] || EYES.energetic)[1]) + '</svg>'; }
  var NEED_ICON = {
    food: '<path d="M5 17h24a12 12 0 0 1-24 0Z" fill="none" stroke="' + E + '" stroke-width="3"/><path d="M13 12c-1-3 1-4 0-7M20 12c-1-3 1-4 0-7" stroke="' + E + '" stroke-width="2.5" fill="none"/>',
    fun: '<circle cx="17" cy="17" r="13" fill="none" stroke="' + E + '" stroke-width="3"/><path d="M7 11 27 23M11 28 23 6" stroke="' + E + '" stroke-width="3"/>',
    energy: '<rect x="3" y="10" width="24" height="14" rx="2" fill="none" stroke="' + E + '" stroke-width="3"/><rect x="28" y="14" width="3" height="6" fill="' + E + '"/><rect x="7" y="14" width="4" height="6" fill="' + E + '"/>',
    love: '<path d="M17 29 5 17a6.5 6.5 0 0 1 12-8 6.5 6.5 0 0 1 12 8Z" fill="none" stroke="' + E + '" stroke-width="3" stroke-linejoin="round"/>',
  };
  var NEED_WORD = { food: 'food', fun: 'play', energy: 'rest', love: 'cuddles' };
  var NEEDS = [['food', 'Food', '#E8A13A'], ['fun', 'Fun', '#3E7BD6'], ['energy', 'Rest', '#2BA37A'], ['love', 'Love', '#D9558B']];
  var LEVELS = [['chatty', 'Chatty', 'A sound every 30 seconds at most'], ['normal', 'Normal', 'A sound every 90 seconds at most'], ['quiet', 'Quiet', 'Only taps and alerts']];
  var COLORS = [['personality', "Personality's"], ['#00d4d4', 'Teal'], ['#ffb800', 'Amber'], ['#e0559a', 'Pink']];
  var NEAR = { desk: 'Very close', nearby: 'Nearby', far: 'Far away', away: 'Not around' };
  var MSTAT = { sending: 'sending...', delivered: 'delivered', busy: 'they are busy, try again in a few seconds', bedtime: 'they are asleep for the night', failed: "couldn't reach them" };

  // ---- talking to the Pal ----
  // Fields changed but not saved yet: the refresh leaves them (and the one
  // being typed in) alone. post(..., keys) drops a field's mark once the Pal
  // says the save worked, unless it was edited again meanwhile.
  var D = {}, N = 0, S = null, O = null, busy = false, timer = null;
  ['input', 'change'].forEach(function (t) { root.addEventListener(t, function (e) { if (e.target.id) D[e.target.id] = ++N; }, true); });
  function ed(id) { var el = $(id); return D['u_' + id] || document.activeElement === el; }
  function toast(m) {
    $('toastText').textContent = m; $('toast').hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(function () { $('toast').hidden = true; }, 4000);
  }
  $('toastOk').onclick = function () { $('toast').hidden = true; };
  // A question that needs a yes, shown at the top of the page.
  var ask = (function () {
    var box = document.createElement('div');
    box.className = 'confirm pu-toast'; box.style.background = '#FBEDEA'; box.style.color = '#1D2A2E'; box.hidden = true;
    box.innerHTML = '<span class="grow"></span><div class="row"><button type="button" class="key warn"></button><button type="button" class="key">Cancel</button></div>';
    $('toast').after(box);
    var go = null, bs = box.querySelectorAll('button');
    bs[0].onclick = function () { box.hidden = true; if (go) go(); };
    bs[1].onclick = function () { box.hidden = true; };
    return function (text, label, fn) { box.querySelector('span').textContent = text; bs[0].textContent = label; go = fn; box.hidden = false; box.scrollIntoView({ block: 'nearest' }); };
  })();

  function post(p, b, ok, keys) {
    var snap = {};
    (keys || []).forEach(function (k) { snap['u_' + k] = D['u_' + k]; });
    return T.post(p, b || {}).then(function (r) {
      if (r.status === 401) { if (opt.onUnauthorized) opt.onUnauthorized(); else location.reload(); return false; }
      var j = r.json || {};
      var good = j.ok !== undefined ? !!j.ok : r.status >= 200 && r.status < 300;
      if (good) for (var k in snap) if (D[k] === snap[k]) delete D[k];
      toast(good ? (ok === true ? (j.msg || 'Done') : (ok || 'Done')) : (j.msg || 'That did not work (' + r.status + ')'));
      load();
      return good;
    }, function (e) { toast((e && e.message) || opt.offlineText || 'No answer. Check the WiFi connection.'); return false; });
  }
  function set(args, msg, keys) { return post('/api/settings', args, msg || 'Saved', keys); }
  function on(id, ev, fn) { $(id).addEventListener(ev, fn); }
  function load() {
    if (busy) return Promise.resolve();
    busy = true;
    var need = O ? Promise.resolve() : T.get('/api/options').then(function (r) { if (r.status === 200 && r.json) O = r.json; }, function () {});
    return need.then(function () { return T.get('/api/state'); }).then(function (r) {
      busy = false;
      if (r.status === 401) { if (opt.onUnauthorized) opt.onUnauthorized(); else location.reload(); return; }
      if (r.status !== 200 || !r.json) throw new Error('state ' + r.status);
      S = r.json; render(S);
    }).catch(function () {
      busy = false;
      var c = $('online'); c.className = 'chip wide bad'; c.textContent = "Can't reach the Pal";
    });
  }

  // ---- helpers for the state ----
  function list(k) { return (O && O[k]) || []; }
  function nameOf(k, id) { var x = list(k).find(function (i) { return i.id === id; }); return x ? x.name : id; }
  function skinDef(s, key) { var x = list('skins').find(function (i) { return i.id === s; }); return x ? x[key] : ''; }
  function asleep(j) { return j.bedtime || j.asleep; }
  function mmss(s) { var m = Math.floor(s / 60), r = s % 60; return (m < 10 ? '0' : '') + m + ' | ' + (r < 10 ? '0' : '') + r; }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }
  function minutesText(m) { return m >= 60 && m % 60 === 0 ? plural(m / 60, 'hour') : plural(m, 'minute'); }
  function fill(id, html) { var el = $(id); if (el._h !== html) { el._h = html; el.innerHTML = html; } }
  function pal() { return (S && S.robot) || 'your Pal'; }
  function eyesInUse(j) { return j.eyes === 'auto' ? skinDef(j.skin, 'eyes') : j.eyes; }

  // ---- drawing ----
  function render(j) {
    var c = $('online');
    c.className = 'chip wide ok';
    c.textContent = 'Online' + (opt.onlineText ? ' · ' + opt.onlineText() : (location.host ? ' · ' + location.host : ''));
    $('name').textContent = j.robot || 'CubiPal';
    document.title = j.robot || 'CubiPal';
    root.querySelectorAll('.u-pal').forEach(function (e) { e.textContent = pal(); });
    var skinName = nameOf('skins', j.skin), voiceId = j.comfort && j.comfort.voiceId;
    var voiceName = nameOf('voices', voiceId && voiceId !== 'auto' ? voiceId : skinDef(j.skin, 'voice'));
    $('summary').textContent = skinName + ' skin · ' + nameOf('pers', j.persActive || j.pers) + (voiceName ? ' · ' + voiceName + ' sounds' : '');
    $('desk').hidden = !(j.radar && j.radar.enabled && j.radar.present);
    $('mute').textContent = $('mute2').textContent = j.muted ? 'Unmute' : 'Mute';
    homeAndRoutine(j); character(j); care(j); focus(j); sound(j); friends(j); profiles(j); settings(j);
  }

  function homeAndRoutine(j) {
    var sleepy = asleep(j), awake = j.awakeMin > 0;
    $('mood').textContent = j.bedtime ? 'Asleep for bedtime' : j.asleep ? (j.comfort && j.comfort.away ? 'Asleep: nobody at the desk' : 'Asleep') : 'Feeling ' + j.mood;
    fill('heroEyes', eyeSvg(sleepy ? 'shut' : eyesInUse(j), 54));
    var bits = [j.timerSec > 0 ? (j.timerLabel || 'Focus Timer') + ': ' + mmss(j.timerSec).replace(' | ', ':') + ' left' : 'Focus Timer off'];
    if (j.nextEvent && j.nextEvent.start) {
      var d = new Date(j.nextEvent.start * 1000);
      bits.push('Next: ' + (j.nextEvent.title || 'a meeting') + ' at ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: !!j.h12 }));
    }
    if (awake) bits.push('Staying awake for ' + minutesText(j.awakeMin) + ' more');
    $('homeLine').textContent = bits.join(' · ');
    $('qWake').hidden = !sleepy;
    ['qFocus', 'qMsg', 'qAwake', 'qBed'].forEach(function (id) { $(id).hidden = sleepy; });
    $('qAwake').textContent = awake ? 'Stop staying awake' : 'Stay awake · 1 hour';
    // Routine
    $('bedLine').textContent = j.bedtime ? 'In bedtime' + (j.bedtimeMin > 0 ? ' for about ' + minutesText(j.bedtimeMin >= 60 ? Math.round(j.bedtimeMin / 60) * 60 : j.bedtimeMin) + ' more' : ' (on the schedule)') : 'Not in bedtime';
    $('bedStart').hidden = !!j.bedtime; $('bedWake').hidden = !j.bedtime;
    if (!ed('sstart')) $('sstart').value = j.bsStart;
    if (!ed('send')) $('send').value = j.bsEnd;
    if (!ed('son')) $('son').checked = j.scheduleOn;
    if (!ed('h12')) $('h12').value = j.h12 ? 1 : 0;
    $('clock').textContent = j.time ? 'Local time: ' + j.time : (j.tz ? 'Waiting for the internet clock...' : 'No time zone chosen yet.');
    if (O && !ed('tz') && !ed('tzOther')) {
      var tz = list('tz'), known = tz.some(function (z) { return z.v === j.tz; });
      fill('tz', (j.tz ? '' : '<option value="">Choose your time zone...</option>') + tz.map(function (z) { return '<option value="' + esc(z.v) + '">' + esc(z.l) + '</option>'; }).join('') + '<option value="__other">Other (type it below)</option>');
      $('tz').value = !j.tz ? '' : known ? j.tz : '__other';
      if (!known) $('tzOther').value = j.tz || '';
      $('tzOther').hidden = $('tz').value !== '__other';
    }
    $('awakeBtn').textContent = awake ? 'Stop staying awake' : 'Stay awake';
    $('awakeLine').textContent = awake ? 'Staying awake for ' + minutesText(j.awakeMin) + ' more, then the normal sleep rules.' : j.bedtime ? 'Stay awake ends bedtime first.' : 'Sleeps when you leave the desk and at bedtime.';
    // CubiCare card on Home
    var k = j.care;
    $('homeCare').hidden = !k;
    if (k) {
      $('homeCareMood').textContent = careMood(k);
      fill('homeNeeds', NEEDS.map(function (n) {
        return '<div class="col"><span style="font-size:13px;font-weight:600">' + n[1] + ' · ' + k[n[0]] + '</span><div class="bar"><i style="width:' + k[n[0]] + '%;background:' + n[2] + '"></i></div></div>';
      }).join(''));
    }
  }

  function character(j) {
    var skinName = nameOf('skins', j.skin);
    fill('skins', list('skins').map(function (s) {
      return '<button type="button" class="tile' + (s.id === j.skin ? ' sel' : '') + '" data-skin="' + esc(s.id) + '" title="' + esc(s.desc) + '"><span class="swatch" style="background:' + (SKIN_COLORS[s.id] || '#ccc') + '"></span><b style="font-size:14px">' + esc(s.name) + '</b></button>';
    }).join(''));
    var pers = [{ id: 'skin', name: 'Skin default', desc: skinName + ' is ' + nameOf('pers', skinDef(j.skin, 'pers')) }].concat(list('pers'));
    fill('pers', pers.map(function (p) {
      return '<button type="button" class="tile' + (p.id === j.pers ? ' sel' : '') + '" data-pers="' + esc(p.id) + '"><b>' + esc(p.name) + '</b><small>' + esc(p.desc) + '</small></button>';
    }).join(''));
    var se = skinDef(j.skin, 'eyes');
    fill('eyes', list('eyes').map(function (e) {
      var auto = e.id === 'auto', id = auto ? se : e.id;
      return '<button type="button" class="tile' + (e.id === j.eyes ? ' sel' : '') + '" data-eye="' + esc(e.id) + '"><span class="prev">' + eyeSvg(id, 34) + '</span><b style="font-size:13px">' + esc(e.name) + '</b><small>' + esc(auto ? nameOf('eyes', se) + ' (' + skinName + ')' : (EYES[id] ? EYES[id][0] : e.desc)) + '</small></button>';
    }).join(''));
    var c = j.comfort || {};
    if (!ed('voice')) {
      fill('voice', '<option value="auto">Skin default (' + esc(nameOf('voices', skinDef(j.skin, 'voice'))) + ')</option>' + list('voices').map(function (v) { return '<option value="' + esc(v.id) + '">' + esc(v.name) + '</option>'; }).join(''));
      $('voice').value = c.voiceId || 'auto';
    }
    if (!ed('talk')) $('talk').checked = !!c.voice;
    if (!ed('ey')) $('ey').value = c.eyeY || 0;
    $('eyV').textContent = ($('ey').value > 0 ? '+' : '') + $('ey').value;
    if (!ed('owner')) $('owner').value = j.owner || '';
    if (!ed('robot')) $('robot').value = j.robot || '';
  }

  function careMood(k) {
    if (!k.on) return 'CubiCare is off';
    if (k.paused === 'bedtime') return 'Asleep for bedtime';
    if (k.grumpy) return 'Feeling neglected';
    return k.need ? 'Would like some ' + NEED_WORD[k.need] : 'Happy';
  }
  function care(j) {
    var k = j.care;
    if (!k) return;
    if (!ed('careOn')) $('careOn').checked = k.on;
    if (!ed('careGest')) $('careGest').checked = k.gesture;
    var chip = $('careOnChip'); chip.textContent = k.on ? 'On' : 'Off'; chip.className = 'chip' + (k.on ? ' ok' : '');
    var need = k.on && k.need, shut = asleep(j);
    var eye = '<div class="care-eye' + (shut ? ' shut' : need ? ' low' : '') + '"></div>';
    fill('careEyes', eye + eye + (need && !shut ? '<svg width="32" height="32" viewBox="0 0 34 34" role="img" aria-label="Wants ' + NEED_WORD[k.need] + '">' + NEED_ICON[k.need] + '</svg>' : ''));
    $('careMouth').className = 'mouth' + (need ? ' low' : '');
    $('careMood').textContent = careMood(k);
    fill('careNeeds', NEEDS.map(function (n) {
      var v = k[n[0]], f = Math.round(v / 10), cells = '';
      for (var i = 0; i < 10; i++) cells += i < f ? '<i class="f" style="background:' + n[2] + '"></i>' : '<i></i>';
      return '<div class="col"><div class="row" style="justify-content:space-between"><b>' + n[1] + '</b><span class="sub">' + v + ' / 100</span></div><div class="cells">' + cells + '</div></div>';
    }).join(''));
    root.querySelectorAll('[data-care]').forEach(function (b) { b.disabled = !k.on; });
    $('careStatus').textContent = !k.on ? 'Turn CubiCare on to look after ' + pal() + '.' :
      (k.paused === 'bedtime' ? 'Paused for bedtime. ' : k.paused === 'away' ? 'Paused while it sleeps with nobody here. ' : '') +
      (k.grumpy ? 'It never leaves, it just misses you.' : '');
    var fr = (j.pals && j.pals.friends) || [];
    $('carePlayRow').hidden = !fr.length;
    $('carePlayNote').textContent = fr.length ? 'Both Pals need CubiCare on and must be close by. Playing together gives both of them fun and a little love.' : 'Make friends with another Pal (in Friends) to play together.';
    if (!ed('carePlayTo')) fillFriends('carePlayTo', fr);
  }
  function fillFriends(id, fr) {
    var v = $(id).value;
    fill(id, fr.map(function (f) { return '<option value="' + esc(f.id) + '">' + esc(f.label || f.name) + '</option>'; }).join(''));
    if (v) $(id).value = v;
  }

  var tLeft = 0, tRun = false, preset = 25;
  function focus(j) {
    tLeft = j.timerSec || 0; tRun = tLeft > 0;
    if (!tRun && !ed('tm')) tLeft = (Number($('tm').value) || preset) * 60;
    drawTimer();
    fill('presets', [5, 15, 25, 45, 60].map(function (m) { return '<button type="button" class="key' + (m === preset ? ' on' : '') + '" data-min="' + m + '">' + m + ' minutes</button>'; }).join(''));
    if (!ed('teyes')) $('teyes').checked = j.timerEyes !== false;
    var c = j.comfort || {};
    if (!ed('mq')) $('mq').checked = !!c.meetingQuiet;
    if (!ed('stretch')) $('stretch').value = c.stretchMin;
    if (!ed('away')) $('away').value = c.awayMin;
    var ev = j.nextEvent;
    $('meetLine').textContent = (c.inMeeting ? 'In a meeting now' + (c.meetingQuiet ? ' (quiet). ' : '. ') : '') +
      (ev && ev.start ? 'Up next: ' + (ev.title || 'a meeting') + ' at ' + new Date(ev.start * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: !!j.h12 }) + (ev.chimeLeadMin ? ' (chime ' + plural(ev.chimeLeadMin, 'minute') + ' before)' : '') + '.' : 'No meetings sent to the Pal yet.');
    $('comfortLine').textContent = (c.away ? 'Asleep: nobody at the desk. ' : '') + (c.sittingMin > 0 ? 'Sitting for ' + minutesText(c.sittingMin) + '.' : '');
  }
  function drawTimer() {
    $('timer').textContent = mmss(Math.max(0, tLeft));
    $('timerState').textContent = tRun ? 'Running' + (S && S.timerLabel ? ': ' + S.timerLabel : '') : 'Ready';
    $('tStop').disabled = !tRun;
  }

  function sound(j) {
    if (!ed('vol')) $('vol').value = j.volume;
    $('volV').textContent = $('vol').value;
    var c = j.comfort || {};
    fill('levels', LEVELS.map(function (l) { return '<button type="button" class="tile' + (l[0] === c.soundLevel ? ' sel' : '') + '" data-lvl="' + l[0] + '"><b>' + l[1] + '</b></button>'; }).join(''));
    var lv = LEVELS.find(function (l) { return l[0] === c.soundLevel; });
    $('levelHint').textContent = lv ? lv[2] : '';
    var m = j.mouth || {};
    if (!ed('me')) $('me').checked = !!m.enabled;
    if (!ed('mb')) $('mb').value = m.brightness;
    $('mbV').textContent = Math.round($('mb').value * 100 / 255);
    var mc = String(c.mouthColor || 'personality').toLowerCase(), preset = COLORS.some(function (x) { return x[0] === mc; });
    fill('colors', COLORS.map(function (x) {
      var sel = x[0] === mc ? ' sel' : '';
      return x[0] === 'personality' ? '<button type="button" class="key' + sel + '" data-color="personality" style="min-height:40px;padding:8px 12px">' + x[1] + '</button>'
        : '<button type="button" class="dot' + sel + '" data-color="' + x[0] + '" aria-label="' + x[1] + '" title="' + x[1] + '" style="background:' + x[0] + '"></button>';
    }).join(''));
    if (!ed('mc') && mc !== 'personality') $('mc').value = mc;
    $('mc').classList.toggle('sel', !preset);
    if (!ed('mnt')) $('mnt').checked = !!c.mouthNight;
  }

  function friends(j) {
    var L = j.pals;
    if (!L) return;
    if (!ed('plo')) $('plo').checked = L.on;
    if (!ed('plg')) $('plg').checked = L.greet;
    if (!ed('plf')) $('plf').checked = L.focus;
    $('palMe').hidden = !(L.me && L.on);
    $('palMe').textContent = 'This Pal is Pal ' + (L.me || '');
    $('palStatus').textContent = !L.on ? 'Talking to other Pals is off (below).' : !L.running ? 'Waiting for WiFi.' :
      (L.nearby.length ? plural(L.nearby.length, 'Pal') + ' around' : 'No other Pals heard') + ' (WiFi channel ' + L.channel + ')' +
      (L.quietFor ? '. Keeping quiet: ' + L.quietFor + ' is focusing' : '') + (L.outbox ? '. Last message: ' + (MSTAT[L.outbox.status] || L.outbox.status) : '') + '.';
    if (sentTo && L.outbox && L.outbox.status === 'delivered') { var box = root.querySelector('[data-msg-for="' + sentTo + '"]'); if (box) box.value = ''; sentTo = null; }
    var sig = JSON.stringify(L.friends);
    var typed = {};
    root.querySelectorAll('[data-msg-for]').forEach(function (i) { typed[i.dataset.msgFor] = i.value; });
    if ($('friends')._sig !== sig && !root.querySelector('[data-msg-for]:focus')) {
      $('friends')._sig = sig;
      $('friends').innerHTML = L.friends.length ? L.friends.map(function (f) {
        var n = esc(f.label || f.name);
        return '<div class="tile col" style="gap:10px;cursor:default"><div class="row"><b>' + n + '</b><span class="chip' + (f.near === 'desk' ? ' ok' : '') + '">' + (NEAR[f.near] || f.near) + '</span>' + (f.focus ? '<span class="chip">Focusing</span>' : '') + '</div>' +
          '<input class="field" maxlength="120" data-msg-for="' + esc(f.id) + '" placeholder="Message for ' + n + '" aria-label="Message for ' + n + '" value="' + esc(typed[f.id] || '') + '">' +
          '<div class="row"><button type="button" class="key go" data-send="' + esc(f.id) + '">Send</button><button type="button" class="key" data-play="' + esc(f.id) + '">Play together</button><button type="button" class="key warn" data-unfriend="' + esc(f.id) + '" data-name="' + n + '">Remove</button></div></div>';
      }).join('') : '<p class="sub">No friends yet. Add one below.</p>';
    }
    if (!ed('palAdd')) {
      var v = $('palAdd').value, add = L.nearby.filter(function (x) { return !x.friend; });
      fill('palAdd', add.length ? add.map(function (x) { return '<option value="' + esc(x.id) + '">Pal ' + esc(x.id.slice(-4)) + (x.name ? ' (' + esc(x.name) + ')' : '') + ' · ' + (NEAR[x.bucket] || x.bucket).toLowerCase() + '</option>'; }).join('') : '<option value="">No new Pals nearby</option>');
      if (v) $('palAdd').value = v;
    }
    $('palCodeLine').textContent = L.code ? 'My friend code: ' + L.code.slice(0, 3) + ' ' + L.code.slice(3) + ' (valid for another ' + plural(Math.max(1, L.codeSec), 'second') + ')' :
      L.codeLost === 'tries' ? 'The friend code was used up by wrong tries. Show it again.' : L.codeLost === 'expired' ? 'The friend code expired. Show it again.' : '';
  }

  var pfSel = null;
  function profiles(j) {
    var P = j.profile;
    if (!P) return;
    if (pfSel === null) pfSel = P.active >= 0 ? P.active : 0;
    fill('slots', P.slots.map(function (s) {
      var note = [s.slot === P.def ? 'My defaults' : '', s.slot === P.active ? 'In use' + (P.modified ? ' (changed since)' : '') : ''].filter(Boolean).join(' · ');
      return '<button type="button" class="tile' + (s.slot === pfSel ? ' sel' : s.empty ? ' empty' : '') + '" data-slot-pick="' + s.slot + '" style="min-height:96px"><b>' + (s.empty ? 'Empty' : esc(s.name)) + '</b><small>' + esc(note) + '</small></button>';
    }).join(''));
    var a = P.active >= 0 ? P.slots[P.active] : null;
    $('pfLine').textContent = a ? 'Using ' + a.name + (P.modified ? ' (changed since)' : '') : 'No profile in use';
    var cur = P.slots[pfSel];
    $('pfApply').disabled = $('pfDef').disabled = $('pfDel').disabled = !cur || cur.empty;
  }

  var mqttOpen = false;
  function settings(j) {
    $('wifiLine').textContent = (j.ssid || 'WiFi') + ' (' + j.rssi + ' dBm) · ' + (j.apps ? plural(j.apps, 'paired app') : 'no paired apps');
    var r = j.radar || {};
    if (!ed('re')) $('re').checked = !!r.enabled;
    if (!ed('rd')) $('rd').value = r.maxDist;
    $('rdV').textContent = $('rd').value;
    $('radarLine').textContent = !r.connected ? 'Radar sensor not found.' : !r.enabled ? 'Radar is off.' :
      r.present ? (r.state === 2 ? 'Sitting still at the desk' : r.state === 1 ? 'Moving at the desk' : 'Someone at the desk') + ' (' + r.dist + ' cm)' : 'Desk empty.';
    var m = j.mqtt || {};
    $('mqttLine').textContent = 'Home Assistant over MQTT: ' + (m.enabled ? (m.connected ? 'connected to ' + m.host : 'connecting to ' + m.host + '...') : 'off');
    $('mqttOpen').textContent = m.enabled ? 'Change' : 'Set up';
    $('mqttOpen').hidden = mqttOpen; $('mqttForm').hidden = !mqttOpen;
    if (!ed('mqen')) $('mqen').checked = !!m.enabled;
    if (!ed('mqh')) $('mqh').value = m.host || '';
    if (!ed('mqp')) $('mqp').value = m.port || 1883;
    if (!ed('mqu')) $('mqu').value = m.user || '';
    $('mqw').placeholder = m.hasPass ? 'Password (saved; blank keeps it)' : 'Password (optional)';
    $('info').textContent = 'Version ' + j.fw + (/^0\.0\.0/.test(j.fw) ? ' (development build)' : '') + (j.board ? ' on ' + j.board : '') + '. Started: ' + j.restart + (j.problem ? '. Last problem: ' + j.problem : '') + '.';
    if (j.chip) $('chip').textContent = j.chip;
  }

  // ---- controls ----
  on('mute', 'click', function () { post('/api/mute', { on: S && S.muted ? 0 : 1 }, S && S.muted ? 'Sound is back on' : 'Muted'); });
  on('mute2', 'click', function () { $('mute').click(); });
  // Home
  function startTimer(m, label) { return post('/api/timer', { m: m, label: label || '', eyes: $('teyes').checked ? 1 : 0 }, 'Focus Timer started: ' + plural(Number(m), 'minute') + '.', ['tm', 'tlbl', 'teyes']); }
  on('qFocus', 'click', function () { preset = 25; $('tm').value = 25; startTimer(25, ''); show('focus'); });
  on('qMsg', 'click', function () { $('msgBox').hidden = !$('msgBox').hidden; if (!$('msgBox').hidden) $('msg').focus(); });
  on('msgCancel', 'click', function () { $('msgBox').hidden = true; });
  on('msgSend', 'click', function () { post('/api/message', { text: $('msg').value }, "Sent to the Pal's screen.").then(function (ok) { if (ok) { $('msg').value = ''; $('msgBox').hidden = true; } }); });
  function stayAwake(min) {
    if (S && S.awakeMin > 0) return post('/api/awake', { m: 0 }, 'Back to the normal sleep rules.');
    var go = function () { return post('/api/awake', { m: min }, (S && S.bedtime ? 'Bedtime ended. ' : '') + 'Staying awake for ' + minutesText(min) + '.'); };
    return S && S.bedtime ? T.post('/api/wake', {}).then(go, go) : go();
  }
  on('qAwake', 'click', function () { stayAwake(60); });
  on('awakeBtn', 'click', function () { stayAwake(Number($('ah').value)); });
  function bedNow() { var h = Number($('bh').value); post('/api/bedtime', { h: h }, 'Good night! Bedtime for ' + h + ' hours.' + (S && S.awakeMin > 0 ? ' Stay awake is cancelled.' : '')); }
  on('qBed', 'click', bedNow);
  on('bedStart', 'click', bedNow);
  function wake() { post('/api/wake', {}, S && S.bedtime ? 'Bedtime ended early. Good morning!' : 'Awake!'); }
  on('qWake', 'click', wake);
  on('bedWake', 'click', wake);
  on('saveSched', 'click', function () { post('/api/schedule', { on: $('son').checked ? 1 : 0, start: $('sstart').value, end: $('send').value }, 'Schedule saved', ['son', 'sstart', 'send']); });
  on('tz', 'change', function () { $('tzOther').hidden = $('tz').value !== '__other'; });
  on('saveClock', 'click', function () { post('/api/timezone', { tz: $('tz').value === '__other' ? $('tzOther').value : $('tz').value, h12: $('h12').value }, 'Clock saved', ['tz', 'tzOther', 'h12']); });
  // My Pal
  root.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    var d = b.dataset;
    if (d.skin) post('/api/skin', { id: d.skin }, 'Skin changed');
    else if (d.pers) post('/api/personality', { id: d.pers }, 'Personality changed');
    else if (d.eye) post('/api/eyes', { id: d.eye }, 'Eyes changed');
    else if (d.care) post('/api/care', { act: d.care }, true);
    else if (d.min) { preset = Number(d.min); $('tm').value = preset; delete D.u_tm; if (!tRun) { tLeft = preset * 60; drawTimer(); } if (S) focus(S); }
    else if (d.lvl) set({ sound_lvl: d.lvl }, 'Sound level set');
    else if (d.color) set({ mouth_color: d.color }, 'Mouth color set');
    else if (d.send) { var i = root.querySelector('[data-msg-for="' + d.send + '"]'); sentTo = d.send; post('/api/pals/message', { to: d.send, text: i ? i.value : '' }, true); }
    else if (d.play) post('/api/pals/play', { to: d.play }, true);
    else if (d.unfriend) ask('Stop being friends with ' + d.name + '? It is removed on both Pals.', 'Remove', function () { post('/api/friends/remove', { id: d.unfriend }, 'Removed'); });
    else if (d.slotPick !== undefined) { pfSel = Number(d.slotPick); if (S) profiles(S); }
  });
  var sentTo = null;
  on('voice', 'change', function () { set({ voice_id: $('voice').value }, 'Sound style set: listen!', ['voice']); });
  on('hear', 'click', function () { set({ voice_test: 1 }, 'Listen!'); });
  on('talk', 'change', function () { set({ voice: $('talk').checked ? 1 : 0 }, $('talk').checked ? 'Chatter is on' : 'Chatter is off', ['talk']); });
  on('ey', 'input', function () { $('eyV').textContent = ($('ey').value > 0 ? '+' : '') + $('ey').value; });
  on('ey', 'change', function () { set({ eye_y: $('ey').value }, 'Eye height set', ['ey']); });
  on('saveNames', 'click', function () { post('/api/names', { owner: $('owner').value, robot: $('robot').value }, 'Names saved. They show next time it wakes up.', ['owner', 'robot']); });
  // CubiCare
  on('careOn', 'change', function () { set({ care_on: $('careOn').checked ? 1 : 0 }, $('careOn').checked ? 'CubiCare is on' : 'CubiCare is off: needs are paused', ['careOn']); });
  on('careGest', 'change', function () { set({ care_gest: $('careGest').checked ? 1 : 0 }, 'Saved', ['careGest']); });
  on('carePlay', 'click', function () { post('/api/pals/play', { to: $('carePlayTo').value }, true); });
  // Focus
  on('tStart', 'click', function () { var m = Math.round(Number($('tm').value)); if (!(m >= 1 && m <= 180)) return toast('Pick 1 to 180 minutes'); startTimer(m, $('tlbl').value); });
  on('tStop', 'click', function () { post('/api/timer', { m: 0 }, 'Focus Timer stopped'); });
  on('teyes', 'change', function () { if (tRun) toast('This applies to the next timer.'); });
  on('mq', 'change', function () { set({ meet_quiet: $('mq').checked ? 1 : 0 }, 'Saved', ['mq']); });
  on('stretch', 'change', function () { set({ stretch_min: $('stretch').value }, 'Saved', ['stretch']); });
  on('away', 'change', function () { set({ away_min: $('away').value }, 'Saved', ['away']); });
  // Sound and light
  on('vol', 'input', function () { $('volV').textContent = $('vol').value; });
  on('vol', 'change', function () { post('/api/volume', { v: $('vol').value }, 'Volume set', ['vol']); });
  function mouth(msg) { post('/api/mouth', { enabled: $('me').checked ? 1 : 0, brightness: $('mb').value }, msg, ['me', 'mb']); }
  on('me', 'change', function () { mouth($('me').checked ? 'Mouth light on' : 'Mouth light off'); });
  on('mb', 'input', function () { $('mbV').textContent = Math.round($('mb').value * 100 / 255); });
  on('mb', 'change', function () { mouth('Brightness set'); });
  on('mc', 'change', function () { set({ mouth_color: $('mc').value }, 'Mouth color set', ['mc']); });
  on('mnt', 'change', function () { set({ mouth_night: $('mnt').checked ? 1 : 0 }, 'Saved', ['mnt']); });
  // Friends
  on('plo', 'change', function () { set({ pl_on: $('plo').checked ? 1 : 0 }, 'Saved', ['plo']); });
  on('plg', 'change', function () { set({ pl_grt: $('plg').checked ? 1 : 0 }, 'Saved', ['plg']); });
  on('plf', 'change', function () { set({ pl_fq: $('plf').checked ? 1 : 0 }, 'Saved', ['plf']); });
  on('palAddBtn', 'click', function () {
    if (!$('palAdd').value) return toast('No new Pal nearby to add');
    post('/api/friends/add', { id: $('palAdd').value, code: $('palCode').value }, true, ['palCode']).then(function (ok) { if (ok) $('palCode').value = ''; });
  });
  on('palShow', 'click', function () { post('/api/friends/code', {}, true); });
  // Profiles
  function slot() { return S && S.profile ? S.profile.slots[pfSel] : null; }
  on('pfApply', 'click', function () { post('/api/profiles/apply', { slot: pfSel }, 'Profile applied'); });
  on('pfSave', 'click', function () {
    var s = slot(), name = $('pfName').value || (s && !s.empty ? s.name : '');
    if (!name) { $('pfName').focus(); return toast('Type a name for the profile first'); }
    var go = function () { post('/api/profiles/save', { slot: pfSel, name: name }, 'Current settings saved as ' + name, ['pfName']).then(function (ok) { if (ok) $('pfName').value = ''; }); };
    if (s && !s.empty) ask('Replace "' + s.name + '" with the current settings?', 'Replace', go); else go();
  });
  on('pfDef', 'click', function () { post('/api/profiles/default', { slot: pfSel }, 'Set as your defaults'); });
  on('pfRestore', 'click', function () { post('/api/profiles/apply', { slot: 'default' }, 'Back to your defaults'); });
  on('pfDel', 'click', function () { var s = slot(); ask('Delete the profile "' + (s ? s.name : '') + '"?', 'Delete', function () { post('/api/profiles/delete', { slot: pfSel }, 'Deleted'); }); });
  on('pfFactory', 'click', function () {
    ask('Go back to the factory settings? This switches CubiCare off, turns sound on and the bedtime schedule off. WiFi, names, pairing, time zone, clock, eye height and saved profiles are kept.', 'Restore factory settings',
      function () { post('/api/profiles/apply', { slot: 'factory' }, 'Factory settings restored'); });
  });
  // Settings
  on('forget', 'click', function () { ask('Forget the home WiFi? The Pal turns on its setup hotspot and this page disconnects.', 'Forget WiFi', function () { post('/api/forgetwifi', {}, 'Done. Join the hotspot shown on the eyes.'); }); });
  on('signout', 'click', function () { T.post('/api/logout', {}).then(function () { location.reload(); }); });
  on('unpair', 'click', function () {
    ask('Unpair every app? Each one needs the 8-digit code to pair again' + (opt.desktop ? ', including this one.' : '.'), 'Unpair apps', function () { post('/api/apps/revoke', {}, 'All apps unpaired'); });
  });
  on('reset', 'click', function () { ask('Factory reset erases everything: WiFi, names, setup code, profiles and friends.', 'Erase everything', function () { post('/api/factoryreset', {}, 'Resetting... Look at the eyes for the new setup hotspot.'); }); });
  function radar(msg) { post('/api/radar', { enabled: $('re').checked ? 1 : 0, max_dist: $('rd').value }, msg, ['re', 'rd']); }
  on('re', 'change', function () { radar($('re').checked ? 'Radar on' : 'Radar off'); });
  on('rd', 'input', function () { $('rdV').textContent = $('rd').value; });
  on('rd', 'change', function () { radar('Desk range set'); });
  on('mqttOpen', 'click', function () { mqttOpen = true; if (S) settings(S); });
  on('mqttCancel', 'click', function () { mqttOpen = false; ['mqen', 'mqh', 'mqp', 'mqu', 'mqw', 'mqwc'].forEach(function (k) { delete D['u_' + k]; }); $('mqw').value = ''; if (S) settings(S); });
  on('mqttSave', 'click', function () {
    post('/api/mqtt', { enabled: $('mqen').checked ? 1 : 0, host: $('mqh').value, port: $('mqp').value, user: $('mqu').value, pass: $('mqw').value, clearpass: $('mqwc').checked ? 1 : 0 }, 'Smart home settings saved', ['mqen', 'mqh', 'mqp', 'mqu', 'mqw', 'mqwc'])
      .then(function (ok) { if (ok) { mqttOpen = false; $('mqw').value = ''; $('mqwc').checked = false; if (S) settings(S); } });
  });
  on('upload', 'click', function () {
    var f = $('fw').files[0];
    if (!f) return toast('Choose a .bin file first');
    var x = new XMLHttpRequest(), d = new FormData();
    d.append('fw', f);
    x.open('POST', '/api/update'); x.setRequestHeader('X-Pet', '1');
    x.upload.onprogress = function (e) { $('upState').textContent = 'Uploading ' + Math.round(100 * e.loaded / e.total) + '%'; };
    x.onload = function () {
      var m = ''; try { m = JSON.parse(x.responseText).msg || ''; } catch (e) { /* not JSON */ }
      $('upState').textContent = x.status === 200 ? 'Done. Restarting now.' : (m || 'Failed (' + x.status + ')') + '. Nothing was changed.';
    };
    x.onerror = function () { $('upState').textContent = 'Connection lost. If it restarted, the update worked.'; };
    x.send(d);
  });

  // The countdown ticks here between refreshes, so it moves every second.
  var tick = setInterval(function () { if (tRun && tLeft > 0) { tLeft--; drawTimer(); } }, 1000);
  load();
  timer = setInterval(load, opt.pollMs || 2000);
  return {
    show: show,
    refresh: load,
    stop: function () { clearInterval(timer); clearInterval(tick); },
  };
}
