const R = require('../assets/tools/radio-watch-sync.js');
const at = (s) => Date.parse(s + '+08:00');
const code = (s) => R.frame(at(s)).slice(1).join('');

// Reads a frame back into a UTC timestamp, checking both parity bits and the weekday.
function decode(s) {
  const v = (a, b) => s.slice(a, b + 1).reduce((n, x) => n * 4 + x, 0);
  const ones = (a, b) => s.slice(a, b + 1).reduce((n, x) => n + (x >> 1) + (x & 1), 0);
  eq([s.length, s[0], s[2]], [20, null, 0]);
  eq([ones(1, 9) % 2, ones(11, 18) % 2], [s[10] & 1, s[19] & 1]);
  const t = Date.UTC(2000 + (s[19] >> 1) * 64 + v(16, 18), v(14, 15) - 1, v(11, 13), v(3, 4) + (s[10] >> 1) * 12, v(5, 7), s[1] * 20);
  eq(v(8, 9), new Date(t).getUTCDay() || 7); // Monday 1 to Sunday 7
  return t - 8 * 3600000;
}

test('radio sync: published BPC example, 2004-03-09 09:15 Tuesday', () => {
  eq(code('2004-03-09T09:15:00'), '0021033021021030101');
});
test('radio sync: noon, midnight, Sunday and years from 2064', () => {
  eq(code('2026-12-22T12:00:20'), '1000000022112301220');
  eq(code('2026-12-20T00:00:40'), '2000000130110301221');
  eq(code('2064-02-29T23:59:59'), '2023323113131020003');
});
test('radio sync: every frame decodes to its own start time', () => {
  for (let i = 0; i < 4900; i++) {
    const t = at('2025-01-01T00:00:00') + Math.floor(i * 7919 * 60007 + i * 1234); // spread over 2025-2098; the code has a two-digit year
    eq(decode(R.frame(t)), Math.floor(t / 20000) * 20000);
  }
});
test('radio sync: each second starts silent for 0.1-0.4 s, the marker second has no silence', () => {
  eq([null, 0, 1, 2, 3].map(R.silence), [0, 0.1, 0.2, 0.3, 0.4]);
  eq(R.lows('bpc', at('2026-12-22T12:00:20')).slice(0, 3), [[], [[0, 0.2]], [[0, 0.1]]]);
  const calls = [];
  const gain = { setValueAtTime: (v, t) => calls.push(['set', v, +t.toFixed(3)]), linearRampToValueAtTime: (v, t) => calls.push(['ramp', v, +t.toFixed(3)]) };
  R.pulse(gain, 10, [0, 0.3]);
  eq(calls, [['set', 1, 10], ['ramp', 0, 10.002], ['set', 0, 10.3], ['ramp', 1, 10.302]]);
});
test('radio sync: each tone is a full-level sawtooth at a harmonic of its station that loops without a seam', () => {
  for (const [id, hz3] of [['bpc', 51375], ['jjy40', 40000], ['jjy60', 60000]]) { // three times the tone, to stay whole
    const st = R.STATIONS[id];
    eq([id, st.carrier * 3 / st.divisor], [id, hz3]);
    for (const rate of [44100, 48000]) {
      const s = R.samples(id, rate);
      eq([s.length, s[0]], [rate * st.loop, -1]);
      let worst = 0;
      for (let i = 0; i < s.length; i++) worst = Math.max(worst, Math.abs(s[i] - (2 * ((hz3 * i % (3 * rate)) / (3 * rate)) - 1)));
      eq([id, rate, worst < 1e-6], [id, rate, true]);
      eq(hz3 * s.length % (3 * rate), 0); // whole cycles, so the sample after the last equals the first
    }
  }
});

// JJY, checked against the field table of NICT, which runs the station.
const jst = (s) => Date.parse(s + '+09:00');
const jjy = (s, hours = 9) => R.jjyFrame(jst(s), hours).map((v) => v === null ? '-' : v).join('');
// Reads a frame back as [year, day of year, hour, minute, weekday], checking markers, empty seconds and parity.
function jjyDecode(s) {
  const v = (list) => list.reduce((n, [k, w]) => n + s[k] * w, 0);
  const ones = (list) => list.reduce((n, k) => n + s[k], 0) % 2;
  s.forEach((x, k) => eq(x === 'M', [0, 9, 19, 29, 39, 49, 59].includes(k)));
  eq([4, 10, 11, 14, 20, 21, 24, 34, 35, 38, 40, 53, 54, 55, 56, 57, 58].map((k) => s[k]).join(''), '0'.repeat(17));
  eq([s[36], s[37]], [ones([12, 13, 15, 16, 17, 18]), ones([1, 2, 3, 5, 6, 7, 8])]);
  return [
    2000 + v([[41, 80], [42, 40], [43, 20], [44, 10], [45, 8], [46, 4], [47, 2], [48, 1]]),
    v([[22, 200], [23, 100], [25, 80], [26, 40], [27, 20], [28, 10], [30, 8], [31, 4], [32, 2], [33, 1]]),
    v([[12, 20], [13, 10], [15, 8], [16, 4], [17, 2], [18, 1]]),
    v([[1, 40], [2, 20], [3, 10], [5, 8], [6, 4], [7, 2], [8, 1]]),
    v([[50, 4], [51, 2], [52, 1]])];
}
test('radio sync: JJY for the date NICT uses as its example, 2004 day 92, Thursday 17:25', () => {
  eq(jjy('2004-04-01T17:25:00'), 'M01000101M' + '000100111M' + '000001001M' + '001000010M' + '000000100M' + '100000000M');
});
test('radio sync: JJY at :15 and :45 has the call sign and no year or weekday', () => {
  eq(jjy('2004-04-01T17:15:30'), 'M00100101M' + '000100111M' + '000001001M' + '001000010M' + '---------M' + '000000000M');
  eq(jjy('2026-12-25T09:45:00').slice(40), '---------M000000000M');
  eq(jjy('2026-12-25T09:44:59').slice(40), '000100110M101000000M');
});
test('radio sync: JJY across new year, a leap day and day 366', () => {
  eq(jjyDecode(R.jjyFrame(jst('2026-12-31T23:59:59'), 9)), [2026, 365, 23, 59, 4]);
  eq(jjyDecode(R.jjyFrame(jst('2027-01-01T00:00:00'), 9)), [2027, 1, 0, 0, 5]);
  eq(jjyDecode(R.jjyFrame(jst('2028-02-29T12:00:00'), 9)), [2028, 60, 12, 0, 2]);
  eq(jjyDecode(R.jjyFrame(jst('2028-12-31T08:07:00'), 9)), [2028, 366, 8, 7, 0]);
});
test('radio sync: JJY can send Taiwan time, one hour behind, also across midnight', () => {
  eq(jjyDecode(R.jjyFrame(jst('2027-01-01T00:30:00'), 8)), [2026, 365, 23, 30, 4]);
});
test('radio sync: every JJY frame decodes to its own minute', () => {
  for (let i = 0; i < 2400; i++) { // spread over 2025-2097
    const t = jst('2025-01-01T00:00:00') + i * 15839 * 60000 + i * 1234, d = new Date(t + 9 * 3600000);
    if (d.getUTCMinutes() % 30 === 15) continue;
    const day = Math.floor((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000) + 1;
    eq(jjyDecode(R.jjyFrame(t, 9)), [d.getUTCFullYear(), day, d.getUTCHours(), d.getUTCMinutes(), d.getUTCDay()]);
  }
});
test('radio sync: JJY seconds start with sound; markers last 0.2 s, ones 0.5 s, zeros 0.8 s', () => {
  const f = R.lows('jjy60', jst('2004-04-01T17:25:00'), 9);
  eq([f[0], f[1], f[2]], [[[0.2, 1]], [[0.8, 1]], [[0.5, 1]]]);
});
test('radio sync: the call sign reads JJY JJY in Morse and ends before second 49', () => {
  const lows = R.lows('jjy40', jst('2004-04-01T17:15:00'), 9).slice(40, 49)
    .flatMap((list, k) => list.map((p) => [p[0] + k, p[1] + k]));
  let t = 0, text = '';
  for (const [from, to] of lows) {
    text += Math.round((from - t) / 0.09) === 1 ? '.' : '-';
    eq(from > t && to > from, true);
    const gap = Math.round((to - from) / 0.09);
    if (to === 9) break;
    text += gap === 1 ? '' : gap === 3 ? ' ' : gap === 7 ? '/' : '?';
    t = to;
  }
  eq([text, lows[lows.length - 1][1]], ['.--- .--- -.--/.--- .--- -.--', 9]);
});
test('radio sync: the clock shows UTC+8', () => {
  const c = R.clock(Date.parse('2026-12-31T16:05:09Z'));
  eq([c.time, c.y, c.m, c.d, c.day, c.second], ['00:05:09', 2027, 1, 1, 5, 9]);
  eq(R.TEXT['zh-tw'].date(c), '2027 年 1 月 1 日，星期五（台灣時間，UTC+8）');
  eq(R.TEXT.en.date(c), 'Friday, 1 January 2027 (China and Taiwan time, UTC+8)');
});
test('radio sync: elapsed time is m:ss and keeps counting minutes', () => {
  eq([0, 999, 1000, 65000, 600000, 3661000, -5].map(R.elapsed), ['0:00', '0:00', '0:01', '1:05', '10:00', '61:01', '0:00']);
});
test('radio sync: one odd clock reading does not move the median', () => {
  eq(R.median([5, 900, 4, 6, 5]), 5);
});
