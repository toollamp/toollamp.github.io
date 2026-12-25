// Radio-controlled watch sync (BPC) / 電波錶對時, shared by /zh-tw/ and /en/ pages.
// Plays a 17.125 kHz sawtooth keyed with China's BPC time code. Its 4th harmonic is BPC's 68.5 kHz, so a watch touching
// one side of a pair of wired earphones can read it.
// Pure logic first (testable with node), then page text per language, then DOM wiring.
//
// This signal set a real watch (Citizen H800, iPhone with wired earphones, 2026-12-25). Don't change the tone, the
// silent pulses or the fixed-anchor timing without testing on a watch again. A 13.7 kHz sine did not work reliably,
// and the browser's own sawtooth oscillator drops everything above half the sample rate, which leaves a plain sine.
var RADIO_SYNC = (function () {
  var CARRIER = 68500, DIVISOR = 4;

  // BPC frame holding the time ms: 20 symbols, one per second. Index 0 is the marker (null), the rest are 0-3.
  // It carries the time at the start of the frame, in UTC+8.
  function frame(ms) {
    var d = new Date(Math.floor(ms / 20000) * 20000 + 8 * 3600000); // read with getUTC*
    var h = d.getUTCHours(), y = d.getUTCFullYear() % 100;
    var s = [null, d.getUTCSeconds() / 20, 0];
    function put(v, n) { while (n--) s.push((v >> (2 * n)) & 3); }
    function odd(a, b) { var c = 0; for (; a <= b; a++) c += (s[a] >> 1) + (s[a] & 1); return c & 1; }
    put(h % 12, 2); put(d.getUTCMinutes(), 3); put(d.getUTCDay() || 7, 2);
    s.push((h >= 12 ? 2 : 0) + odd(1, 9));
    put(d.getUTCDate(), 3); put(d.getUTCMonth() + 1, 2); put(y & 63, 3);
    s.push((y >> 6) * 2 + odd(11, 18));
    return s;
  }

  // Seconds of silence at the start of a second: 0.1-0.4 for symbols 0-3, none for the marker.
  function silence(symbol) { return symbol === null ? 0 : (symbol + 1) / 10; }

  // One second of the sawtooth, computed sample by sample so its upper harmonics fold back below half the sample rate
  // instead of being filtered out. A second holds a whole number of cycles, so the loop has no seam.
  function samples(rate) {
    var out = new Float32Array(rate);
    for (var i = 0; i < rate; i++) out[i] = 2 * ((CARRIER / DIVISOR * i / rate) % 1) - 1;
    return out;
  }

  // Schedule the silence of one second on a gain AudioParam; t is the second's start on the audio clock.
  function pulse(gain, t, symbol) {
    var w = silence(symbol);
    if (!w) return;
    gain.setValueAtTime(1, t); gain.linearRampToValueAtTime(0, t + 0.002);
    gain.setValueAtTime(0, t + w); gain.linearRampToValueAtTime(1, t + w + 0.002);
  }

  function median(list) { return list.slice().sort(function (a, b) { return a - b; })[list.length >> 1]; }

  function p2(n) { return (n < 10 ? '0' : '') + n; }
  // Clock parts in UTC+8.
  function clock(ms) {
    var d = new Date(ms + 8 * 3600000);
    return {
      time: p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ':' + p2(d.getUTCSeconds()),
      y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), day: d.getUTCDay(), second: d.getUTCSeconds()
    };
  }

  // Time since start as m:ss; minutes keep counting past 59.
  function elapsed(ms) { var s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ':' + p2(s % 60); }

  // Everything the script writes on the page, per language. Both languages must have the same keys.
  var TEXT = {
    'zh-tw': {
      date: function (c) { return c.y + ' 年 ' + c.m + ' 月 ' + c.d + ' 日，星期' + '日一二三四五六'[c.day] + '（台灣時間，UTC+8）'; },
      start: '開始發送', stop: '停止',
      idle: '時間取自這台裝置的系統時間。',
      preparing: '準備中，約 2 秒後開始送時間碼。',
      sending: '發送中。', awake: '螢幕會保持開著。', keepAwake: '請不要讓螢幕關掉。',
      stopped: '已停止。',
      hidden: '離開頁面時已停止，請重新按「開始發送」。',
      interrupted: '聲音中斷了，請檢查耳機，再按「開始發送」。',
      failed: '這個瀏覽器沒辦法播放聲音，請更新瀏覽器或換一個再試。'
    },
    en: {
      date: function (c) {
        return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][c.day] + ', ' + c.d + ' ' +
          ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][c.m - 1] +
          ' ' + c.y + ' (China and Taiwan time, UTC+8)';
      },
      start: 'Start sending', stop: 'Stop',
      idle: 'The time comes from this device’s clock.',
      preparing: 'Getting ready. The time code starts in about 2 seconds.',
      sending: 'Sending. ', awake: 'The screen will stay on.', keepAwake: 'Don’t let the screen turn off.',
      stopped: 'Stopped.',
      hidden: 'Sending stopped because you left the page. Press “Start sending” again.',
      interrupted: 'The sound was interrupted. Check the earphones, then press “Start sending” again.',
      failed: 'This browser can’t play the sound. Update it or try another browser.'
    }
  };

  return { CARRIER: CARRIER, DIVISOR: DIVISOR, frame: frame, silence: silence, samples: samples, pulse: pulse,
    median: median, clock: clock, elapsed: elapsed, TEXT: TEXT };
})();
if (typeof module !== 'undefined') module.exports = RADIO_SYNC;

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', function () {
  var R = RADIO_SYNC, T = R.TEXT[document.documentElement.lang === 'en' ? 'en' : 'zh-tw'];
  var $ = function (id) { return document.getElementById(id); };
  var ctx = null, source, gain, timer, next, anchor, seen, began, lock = null;
  var bars = [];
  for (var i = 0; i < 20; i++) bars.push($('sync-frame').appendChild(document.createElement('i')));

  function say(text) { $('sync-status').textContent = text; }
  function draw() {
    var now = Date.now(), c = R.clock(now), f = R.frame(now);
    $('sync-time').textContent = c.time;
    $('sync-date').textContent = T.date(c);
    if (ctx) $('sync-elapsed').textContent = R.elapsed(now - began); // stays on the last value after stopping
    bars.forEach(function (b, k) {
      b.style.height = Math.max(4, R.silence(f[k]) * 250) + '%';
      b.className = k === c.second % 20 ? 'now' : '';
    });
  }

  // Date.now() at which the audio clock reads 0, including the output delay where the browser reports it.
  function epoch() {
    return Date.now() - (ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0)) * 1000;
  }
  // Seconds are placed from one fixed anchor, so their spacing is exact. A single epoch() reading can be off by tens
  // of ms, so the anchor is the median of about a second of readings, taken once.
  function schedule() {
    if (ctx.state !== 'running') { stop(T.interrupted); return; }
    if (anchor === null) {
      if (ctx.currentTime < 1) return; // the reported delay settles after about a second
      seen.push(epoch());
      if (ctx.currentTime < 2) return;
      anchor = R.median(seen);
      next = Math.ceil((Date.now() + 300) / 1000) * 1000;
      say(T.sending + (lock ? T.awake : T.keepAwake));
    }
    for (; next < Date.now() + 5000; next += 1000) {
      var k = next / 1000 % 20;
      var t = (next - anchor) / 1000;
      if (t > ctx.currentTime) R.pulse(gain.gain, t, R.frame(next)[k]);
    }
  }

  function start() {
    // Lets iOS play the tone even when the phone is in silent mode, where supported.
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    var c;
    try { c = ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { say(T.failed); return; }
    began = Date.now();
    $('sync-elapsed').textContent = R.elapsed(0);
    $('sync-go').textContent = T.stop;
    say(T.preparing);
    c.resume().then(function () {
      if (ctx !== c) return;
      var data = R.samples(c.sampleRate), buffer = c.createBuffer(1, data.length, c.sampleRate);
      buffer.getChannelData(0).set(data);
      source = c.createBufferSource(); source.buffer = buffer; source.loop = true;
      gain = c.createGain();
      source.connect(gain); gain.connect(c.destination); source.start();
      anchor = null; seen = [];
      timer = setInterval(schedule, 100);
      if (navigator.wakeLock) navigator.wakeLock.request('screen').then(function (l) {
        if (ctx === c) lock = l; else l.release();
      }, function () {});
    }).catch(function () { if (ctx === c) stop(T.failed); });
  }
  function stop(text) {
    clearInterval(timer);
    if (ctx) ctx.close();
    ctx = null;
    if (lock) lock.release();
    lock = null;
    $('sync-go').textContent = T.start;
    say(text);
  }

  $('sync-go').addEventListener('click', function () { if (ctx) stop(T.stopped); else start(); });
  document.addEventListener('visibilitychange', function () { if (document.hidden && ctx) stop(T.hidden); });
  $('sync-go').textContent = T.start;
  say(T.idle);
  draw();
  setInterval(draw, 200);
});
