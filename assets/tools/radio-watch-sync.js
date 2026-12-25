// Radio-controlled watch sync (BPC and JJY) / 電波錶對時, shared by /zh-tw/ and /en/ pages.
// Plays a 17.125 kHz sawtooth keyed with China's BPC time code. Its 4th harmonic is BPC's 68.5 kHz, so a watch touching
// one side of a pair of wired earphones can read it. Japan's JJY works the same way through the 3rd harmonic of 13.33 or
// 20 kHz.
// Pure logic first (testable with node), then page text per language, then DOM wiring.
//
// The BPC signal set a real watch (Citizen H800, iPhone with wired earphones, 2026-12-25). Don't change the tone, the
// silent pulses or the fixed-anchor timing without testing on a watch again. A 13.7 kHz sine did not work reliably,
// and the browser's own sawtooth oscillator drops everything above half the sample rate, which leaves a plain sine.
// JJY has not been tested on a watch yet.
var RADIO_SYNC = (function () {
  // divisor: the harmonic that gives the carrier. loop: seconds of tone that hold a whole number of cycles.
  // seconds: length of one time code frame.
  var STATIONS = {
    bpc: { carrier: 68500, divisor: 4, loop: 1, seconds: 20 },
    jjy40: { carrier: 40000, divisor: 3, loop: 3, seconds: 60 },
    jjy60: { carrier: 60000, divisor: 3, loop: 1, seconds: 60 }
  };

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

  // JJY frame for the minute holding ms: 60 symbols, one per second: 'M' (marker), 0 or 1. hours is the UTC offset of the
  // time to send: 9 for standard JJY, 8 to make a watch that knows only Japan time show Taiwan time.
  // At :15 and :45 seconds 40-48 are the call sign (null here), and seconds 50-55 announce outages (none, so all 0).
  function jjyFrame(ms, hours) {
    var d = new Date(Math.floor(ms / 60000) * 60000 + hours * 3600000), y = d.getUTCFullYear(), m = d.getUTCMinutes();
    var s = [], i;
    for (i = 0; i < 60; i++) s.push(i === 0 || i % 10 === 9 ? 'M' : 0);
    // Writes the BCD digits of v and returns their parity. at lists [second, weight], largest weight first.
    function put(v, at) {
      var ones = 0;
      at.forEach(function (p) { if (v >= p[1]) { v -= p[1]; s[p[0]] = 1; ones++; } });
      return ones & 1;
    }
    s[37] = put(m, [[1, 40], [2, 20], [3, 10], [5, 8], [6, 4], [7, 2], [8, 1]]);
    s[36] = put(d.getUTCHours(), [[12, 20], [13, 10], [15, 8], [16, 4], [17, 2], [18, 1]]);
    put((Date.UTC(y, d.getUTCMonth(), d.getUTCDate()) - Date.UTC(y, 0, 0)) / 86400000, // 1 January is day 1
      [[22, 200], [23, 100], [25, 80], [26, 40], [27, 20], [28, 10], [30, 8], [31, 4], [32, 2], [33, 1]]);
    if (m === 15 || m === 45) {
      for (i = 40; i < 49; i++) s[i] = null;
    } else {
      put(y % 100, [[41, 80], [42, 40], [43, 20], [44, 10], [45, 8], [46, 4], [47, 2], [48, 1]]);
      put(d.getUTCDay(), [[50, 4], [51, 2], [52, 1]]); // Sunday 0
    }
    return s;
  }

  // Silences of the call sign, "JJY JJY" in Morse from second 40, as [from, to] in seconds after :40.
  // The published format gives only the seconds it fills, so the dot length is chosen to fit them.
  var CALL_SIGN = (function () {
    var dot = 0.09, t = 0, out = [];
    '.--- .--- -.--/.--- .--- -.--'.split('/').forEach(function (word, w, words) {
      word.split(' ').forEach(function (letter, l, letters) {
        letter.split('').forEach(function (mark, i) {
          var from = t + (mark === '.' ? 1 : 3) * dot;
          t = from + (i < letter.length - 1 ? 1 : l < letters.length - 1 ? 3 : 7) * dot;
          out.push([from, w === words.length - 1 && l === letters.length - 1 && i === letter.length - 1 ? 9 : t]);
        });
      });
    });
    return out;
  })();

  // Silences of every second in the frame holding ms: for each second a list of [from, to], counted from its start.
  // A call sign silence can run into the next second.
  function lows(id, ms, hours) {
    if (id === 'bpc') return frame(ms).map(function (v) { return v === null ? [] : [[0, silence(v)]]; });
    return jjyFrame(ms, hours).map(function (v, k) {
      if (v !== null) return [[v === 'M' ? 0.2 : v ? 0.5 : 0.8, 1]];
      return CALL_SIGN.filter(function (p) { return Math.floor(p[0]) === k - 40; })
        .map(function (p) { return [p[0] - (k - 40), p[1] - (k - 40)]; });
    });
  }

  // One loop of the sawtooth, computed sample by sample so its upper harmonics fold back below half the sample rate
  // instead of being filtered out. The loop holds a whole number of cycles, so it has no seam. Dividing whole numbers
  // once keeps the phase exact where the wave jumps.
  function samples(id, rate) {
    var s = STATIONS[id], out = new Float32Array(rate * s.loop);
    for (var i = 0; i < out.length; i++) out[i] = 2 * ((s.carrier * i / (s.divisor * rate)) % 1) - 1;
    return out;
  }

  // Schedule one silence [from, to] on a gain AudioParam; t is the start of its second on the audio clock.
  function pulse(gain, t, low) {
    gain.setValueAtTime(1, t + low[0]); gain.linearRampToValueAtTime(0, t + low[0] + 0.002);
    gain.setValueAtTime(0, t + low[1]); gain.linearRampToValueAtTime(1, t + low[1] + 0.002);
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
      heading: { bpc: 'BPC 時間碼（17.125 kHz）', jjy40: 'JJY 40 時間碼（13.33 kHz）', jjy60: 'JJY 60 時間碼（20 kHz）' },
      hours: 8,
      sends: {
        8: '錶會直接顯示台灣時間。適合沒有城市設定，或城市設在東京的錶。',
        9: '標準 JJY。城市設在台北的錶會自己換算成台灣時間，設在東京的會顯示日本時間。'
      },
      switched: '換了設定，已停止。請重新按「開始發送」。',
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
      heading: { bpc: 'BPC time code (17.125 kHz)', jjy40: 'JJY 40 time code (13.33 kHz)', jjy60: 'JJY 60 time code (20 kHz)' },
      hours: 9,
      sends: {
        8: 'For showing Taiwan time on a watch that has no city setting or is set to Tokyo.',
        9: 'Standard JJY. A watch set to your own city converts it to local time. One set to Tokyo shows Japan time.'
      },
      switched: 'Stopped because you changed a setting. Press “Start sending” again.',
      idle: 'The time comes from this device’s clock.',
      preparing: 'Getting ready. The time code starts in about 2 seconds.',
      sending: 'Sending. ', awake: 'The screen will stay on.', keepAwake: 'Don’t let the screen turn off.',
      stopped: 'Stopped.',
      hidden: 'Sending stopped because you left the page. Press “Start sending” again.',
      interrupted: 'The sound was interrupted. Check the earphones, then press “Start sending” again.',
      failed: 'This browser can’t play the sound. Update it or try another browser.'
    }
  };

  return { STATIONS: STATIONS, frame: frame, silence: silence, jjyFrame: jjyFrame, lows: lows, samples: samples,
    pulse: pulse, median: median, clock: clock, elapsed: elapsed, TEXT: TEXT };
})();
if (typeof module !== 'undefined') module.exports = RADIO_SYNC;

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', function () {
  var R = RADIO_SYNC, T = R.TEXT[document.documentElement.lang === 'en' ? 'en' : 'zh-tw'];
  var $ = function (id) { return document.getElementById(id); };
  var ctx = null, source, gain, timer, next, anchor, seen, began, lock = null;
  var station = 'bpc', hours = T.hours, bars = [];

  function say(text) { $('sync-status').textContent = text; }
  function draw() {
    var now = Date.now(), c = R.clock(now), size = R.STATIONS[station].seconds, f = R.lows(station, now, hours);
    if (bars.length !== size) {
      $('sync-frame').innerHTML = new Array(size + 1).join('<i></i>');
      $('sync-frame').classList.toggle('long', size > 20);
      bars = [].slice.call($('sync-frame').children);
    }
    $('sync-time').textContent = c.time;
    $('sync-date').textContent = T.date(c);
    if (ctx) $('sync-elapsed').textContent = R.elapsed(now - began); // stays on the last value after stopping
    bars.forEach(function (b, k) {
      var low = f[k].reduce(function (sum, p) { return sum + p[1] - p[0]; }, 0);
      b.style.height = Math.min(100, Math.max(4, low * (size > 20 ? 125 : 250))) + '%';
      b.className = k === c.second % size ? 'now' : '';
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
      var t = (next - anchor) / 1000;
      if (t <= ctx.currentTime) continue;
      R.lows(station, next, hours)[next / 1000 % R.STATIONS[station].seconds].forEach(function (low) {
        R.pulse(gain.gain, t, low);
      });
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
      var data = R.samples(station, c.sampleRate), buffer = c.createBuffer(1, data.length, c.sampleRate);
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

  // Station and time buttons. Changing either stops the signal, so a watch never gets a mix of two.
  function choose() {
    if (ctx) stop(T.switched);
    document.querySelectorAll('[data-station]').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.station === station); });
    document.querySelectorAll('[data-hours]').forEach(function (b) { b.setAttribute('aria-pressed', +b.dataset.hours === hours); });
    $('sync-h').textContent = T.heading[station];
    $('sync-jjy').hidden = station === 'bpc';
    $('sync-sends').textContent = T.sends[hours];
    draw();
  }
  document.querySelectorAll('[data-station]').forEach(function (b) {
    b.addEventListener('click', function () { if (station !== b.dataset.station) { station = b.dataset.station; choose(); } });
  });
  document.querySelectorAll('[data-hours]').forEach(function (b) {
    b.addEventListener('click', function () { if (hours !== +b.dataset.hours) { hours = +b.dataset.hours; choose(); } });
  });

  $('sync-go').addEventListener('click', function () { if (ctx) stop(T.stopped); else start(); });
  document.addEventListener('visibilitychange', function () { if (document.hidden && ctx) stop(T.hidden); });
  $('sync-go').textContent = T.start;
  say(T.idle);
  choose();
  setInterval(draw, 200);
});
