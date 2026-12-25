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
  const calls = [];
  const gain = { setValueAtTime: (v, t) => calls.push(['set', v, +t.toFixed(3)]), linearRampToValueAtTime: (v, t) => calls.push(['ramp', v, +t.toFixed(3)]) };
  R.pulse(gain, 10, null);
  eq(calls, []);
  R.pulse(gain, 10, 2);
  eq(calls, [['set', 1, 10], ['ramp', 0, 10.002], ['set', 0, 10.3], ['ramp', 1, 10.302]]);
});
test('radio sync: the tone is a full-level 17.125 kHz sawtooth that loops without a seam', () => {
  const hz = R.CARRIER / R.DIVISOR;
  eq(hz, 17125);
  for (const rate of [44100, 48000]) {
    const s = R.samples(rate);
    eq([s.length, s[0]], [rate, -1]);
    let worst = 0, peak = 0;
    for (let i = 0; i < rate; i++) {
      worst = Math.max(worst, Math.abs(s[i] - (2 * ((hz * i % rate) / rate) - 1)));
      peak = Math.max(peak, Math.abs(s[i]));
    }
    eq([rate, worst < 1e-5, peak], [rate, true, 1]);
    eq(hz * s.length % rate, 0); // whole cycles, so the sample after the last equals the first
  }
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
