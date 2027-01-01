/* 엡손 LW-C610 바로 인쇄 (안드로이드 크롬, 블루투스 직렬 연결)
   순서와 값은 tyalie/RE-epson-label-printer(MIT, Copyright (c) 2025 Sophie Tyalie)의 LW-C410 실제 통신 기록을 따르고 점 수와 여백만 360dpi로 바꿨다.
   2027-01-01 갤럭시 S25와 C610, 12mm 테이프로 인쇄 확인. 다른 폭은 아직 확인 전 */
const LW = (() => {
  const SPP = '00001101-0000-1000-8000-00805f9b34fb', EDGE = 142;  // EDGE: 앞뒤로 꼭 생기는 빈 곳 10mm (360dpi)
  const TW = { '0B': 4, '5B': 4, '01': 6, '51': 6, '02': 9, '52': 9, '03': 12, '53': 12, '04': 18, '54': 18, '05': 24, '55': 24 };
  const ER = { '01': '커터에 문제가 있어요', '06': '테이프가 없어요', '15': '인쇄 헤드가 뜨거워요. 조금 식혀 주세요', '21': '뚜껑이 열려 있어요', '42': '테이프를 다 썼어요' };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const fail = (m, sent) => Object.assign(new Error(m), { say: 1, sent });
  const limit = (p, ms) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(Object.assign(new Error('시간 초과'), { late: 1 })), ms); })]).finally(() => clearTimeout(t)); };
  const frame = (c, ...v) => [0x1B, 0x7B, v.length + 3, c, ...v, c + v.reduce((a, b) => a + b, 0) & 255, 0x7D];
  const le = (n, k) => Array.from({ length: k }, (_, i) => n >> 8 * i & 255);
  const Q0 = frame(0x51, 0, 0), Q5 = frame(0x51, 5, 0), RESET = frame(0x21), END = frame(0x40);
  let log = [], t0 = 0, again = false, busy = false;
  const note = s => log.push(((performance.now() - t0) / 1000).toFixed(2) + '초 ' + s);

  /* 흑백 그림(가로 w, 세로 h 점)을 인쇄 줄 정보로. 양 끝에 이미 있는 빈 곳은 여백 10mm에 포함한다 */
  function plan(w, h, at) {
    const blank = x => { for (let y = 0; y < h; y++) if (at(x, y)) return false; return true; };
    let a = 0, b = 0; while (a < w && blank(a)) a++; while (b < w - a && blank(w - 1 - b)) b++;
    const pre = Math.max(0, EDGE - a), post = Math.max(0, EDGE - b); return { w, h, at, pre, rows: pre + w + post, empty: a === w };
  }
  function job({ w, h, at, pre, rows }, dots = h, edge = EDGE) {
    const B = dots + 7 >> 3, off = dots - h >> 1, out = [...END, ...frame(0x7B, 0, 0, 0x53, 0x54), ...frame(0x43, 2, 2, 1, 1), ...frame(0x44, 5), ...frame(0x47), ...Q5, ...frame(0x4C, ...le(rows, 4)), ...frame(0x54, ...le(edge, 2))];
    const u = new Uint8Array(out.length + rows * (8 + B) + 1 + END.length); u.set(out); let p = out.length;
    for (let r = 0; r < rows; r++) { u.set([0x1B, 0x2E, 0, 0, 0, 1, dots & 255, dots >> 8], p); p += 8; const x = r - pre; if (x >= 0 && x < w) for (let y = 0; y < h; y++) if (at(x, y)) { const i = dots - 1 - off - y; u[p + (i >> 3)] |= 128 >> (i & 7); } p += B; }
    u[p++] = 0x0C; u.set(END, p); return u;
  }

  async function pick() {
    const s = navigator.serial; if (!again) { const P = (await s.getPorts()).filter(p => p.getInfo().bluetoothServiceClassId === SPP); if (P.length === 1) return P[0]; }
    try { return await s.requestPort({ allowedBluetoothServiceClassIds: [SPP], filters: [{ bluetoothServiceClassId: SPP }] }); }
    catch (e) { note(e.name + ' ' + e.message); throw fail('라벨기를 고르지 않았어요. 목록이 비어 있으면 폰 블루투스 설정에 LW-C610이 등록되어 있는지 보고, 폰 설정의 애플리케이션 → Chrome에서 ‘강제 종료’한 뒤 다시 열어 주세요.'); }
  }

  /* pl: plan() 결과, tape: 앱에서 고른 폭(mm), say: 진행 상황을 보여 줄 함수 */
  async function print(pl, tape, say) {
    if (busy) return; busy = true; log = []; t0 = performance.now(); let reader, writer, pump, port, lost = null, ask = false, sent = false, hung = false, buf = [], seen = [], last = '';
    try {
      say('라벨기를 찾는 중이에요'); port = await pick(); say('라벨기에 연결하는 중이에요');
      try { const o = port.open({ baudRate: 115200, bufferSize: 4096 }); o.catch(() => { }); await limit(o, 30000); }
      catch (e) { note('연결 실패 ' + e.name + ' ' + e.message); again = true; throw fail('라벨기에 연결하지 못했어요. 라벨기가 켜져 있는지 보고, 엡손 앱을 닫은 뒤 다시 눌러 주세요.' + (e.late ? ' 계속 안 되면 이 페이지를 새로 고쳐 주세요.' : '')); }
      again = false; note('연결됨'); writer = port.writable.getWriter(); reader = port.readable.getReader();
      pump = (async () => { try { for (; ;) { const { value, done } = await reader.read(); if (done) break; buf.push(...value);
        for (; ;) { const t = String.fromCharCode(...buf), a = t.indexOf('@BDC ST'); if (a < 0 || buf.length < a + 64) break; const m = t.slice(a, a + 63); buf = buf.slice(a + 64); const o = {}; for (const [, k, v] of m.matchAll(/([A-Z]{2}):([0-9A-F]{2})/g)) o[k] = v; if (!o.ST) continue; seen.push(o); if (m !== last) note('상태 ' + m.slice(9)); last = m; } } } catch (e) { lost = e; note('끊김 ' + e.message); } })();
      const send = async b => { for (let i = 0; i < b.length; i += 512) { if (lost) throw lost; await limit(writer.write(Uint8Array.from(b.slice(i, i + 512))), 30000); } };
      const next = async n => { const s = performance.now(); while (!lost && seen.length <= n && performance.now() - s < 4000) await sleep(40); return seen.length > n ? seen[seen.length - 1] : null; };
      const check = o => { if (!o) throw fail('라벨기가 대답하지 않아요. 라벨기를 껐다 켜고 다시 해 주세요.'); if (o.ER !== '00') throw fail((ER[o.ER] || '라벨기에 문제가 있어요 (' + o.ER + ')') + '. 확인하고 다시 눌러 주세요.'); };
      await sleep(400); await send(Q0); let o = await next(0); check(o);
      if (!['00', '04', '05'].includes(o.ST)) throw fail('라벨기가 다른 일을 하고 있어요. 잠시 뒤 다시 눌러 주세요.');
      if (TW[o.TW] !== tape) throw fail(TW[o.TW] ? `라벨기에는 ${TW[o.TW]}mm 테이프가 있는데 이 라벨은 ${tape}mm예요. 테이프를 바꾸거나 앱에서 폭을 바꿔 주세요.` : `라벨기에 끼운 테이프 폭을 알 수 없어요 (${o.TW}).`);
      await send(RESET); ask = true; let n = seen.length; await send(Q5); check(await next(n));
      say('인쇄하는 중이에요. 화면을 켜 두세요'); n = seen.length; sent = true; const data = job(pl, tape === 12 ? 144 : pl.h); note('인쇄 ' + data.length + '바이트, ' + pl.rows + '줄'); await send(data);
      const s = performance.now(), max = 30000 + pl.rows / 14.17 / 3 * 1000; let moved = false;
      for (; ;) { for (; n < seen.length; n++) { const q = seen[n]; if (q.ER !== '00') throw fail('인쇄하다가 멈췄어요. ' + (ER[q.ER] || '문제 번호 ' + q.ER) + '.', 1); if (['01', '02', '03'].includes(q.ST)) moved = true; if (q.ST === '05' || moved && (q.ST === '00' || q.ST === '04')) { note('끝'); return true; } }
        if (lost) throw lost; if (performance.now() - s > max) throw fail('인쇄가 끝났다는 대답이 없어요. 라벨이 나왔는지 봐 주세요.', 1); await sleep(40); }
    } catch (e) {
      hung = !!e.late; note('멈춤 ' + e.message); if (e.say) throw e;
      throw fail(sent ? '인쇄 중에 연결이 끊겼어요. 라벨기가 계속 움직이면 전원을 꺼 주세요.' : '연결이 끊겼어요. 라벨기를 가까이 두고 다시 눌러 주세요.', sent);
    } finally {
      const q = async p => { try { await limit(Promise.resolve(p), 2000); } catch { } };
      if (writer && ask && !lost && !hung) for (let i = 0; i < 2; i++) { await q(writer.write(Uint8Array.from(Q0))); await sleep(250); }
      if (reader) { await q(reader.cancel()); await q(pump); try { reader.releaseLock(); } catch { } }
      if (writer) { try { writer.releaseLock(); } catch { } await q(port.close()); } busy = false;
    }
  }
  return { can: 'serial' in navigator && /Android/.test(navigator.userAgent), plan, job, print, log: () => log.join('\n'), Q0, Q5, RESET };
})();
