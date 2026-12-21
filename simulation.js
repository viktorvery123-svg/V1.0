// <<<FILE: 01/02 PART START tactics_guard.js |>>>
(function (global) {
  const TACTIC_GUARDS = Object.freeze({
    maxActiveProfiles: 2,
    allowMidRunSwitch: false,
    tradeoffMin: 0.15,
    setMultDefault: 1.08,
    driftAlertPct: 30,
    ogreReviveTimerMutatedByBurst: false,
  });

  function calcTradeoffCombo(profiles = [], opts = {}) {
    const active = Array.isArray(profiles)
      ? profiles.slice(0, TACTIC_GUARDS.maxActiveProfiles)
      : [];
    if (!active.length) {
      return { declared: 0, worst: 0, actual: 0, gain: 0, loss: 0 };
    }
    const setMult = Number.isFinite(opts.setMult) ? opts.setMult : TACTIC_GUARDS.setMultDefault;
    const setActive = Boolean(opts.setActive);
    const gainDmg = active.reduce((acc, p) => acc * (1 + (p.gainDmg ?? p.gain ?? 0)), 1);
    const gainOther = active.reduce((acc, p) => acc * (1 + (p.gainOther ?? 0)), 1);
    const loss = 1 - active.reduce((acc, p) => acc * (1 - (p.loss ?? 0)), 1);

    const effDeclared = gainDmg * gainOther - 1;
    const effWorst = gainDmg * setMult * gainOther - 1;
    const effActual = gainDmg * (setActive ? setMult : 1) * gainOther - 1;

    return {
      declared: effDeclared > 0 ? loss / effDeclared : 0,
      worst: effWorst > 0 ? loss / effWorst : 0,
      actual: effActual > 0 ? loss / effActual : 0,
      gain: effDeclared,
      loss,
    };
  }

  function validateRunEntry(state = {}, opts = {}) {
    const profiles = Array.isArray(state.activeTactics) ? state.activeTactics : [];
    const errors = [];
    if (profiles.length > TACTIC_GUARDS.maxActiveProfiles) {
      errors.push("MAX_PROFILES_EXCEEDED");
    }
    const combo = calcTradeoffCombo(profiles, opts);
    if (profiles.length && combo.worst < TACTIC_GUARDS.tradeoffMin) {
      errors.push("TRADEOFF_WORST_BELOW_MIN");
    }
    const driftPct = combo.declared > 0
      ? (Math.abs(combo.actual - combo.declared) / combo.declared) * 100
      : 0;
    const alerts = driftPct > TACTIC_GUARDS.driftAlertPct ? ["TRADEOFF_DRIFT_GT_30"] : [];
    return { ok: errors.length === 0, errors, alerts, combo, driftPct };
  }

  function canSwitchProfileMidRun(runActive = false) {
    return runActive ? TACTIC_GUARDS.allowMidRunSwitch : true;
  }

  function calcGRunBurstCost(wave, gRun = 0, iWave = 0, alpha = 2.0, floor = 60, capShare = 0.25) {
    const w = Math.max(1, Number(wave) || 1);
    const grossRun = Math.max(0, Number(gRun) || 0);
    const raw = Math.max(0, Number(alpha) || 2.0) * Math.max(0, Number(iWave) || 0);
    if (w <= 15) {
      return Math.max(floor, Math.min(raw, capShare * grossRun));
    }
    return Math.max(floor, raw);
  }

  function buildBurstAuditEvent(e = {}) {
    const poolStart = Math.max(0, Number(e.poolWaveStart) || 0);
    const poolCast = Math.max(0, Number(e.poolAtCast) || 0);
    return {
      run_id: e.runId ?? null,
      wave: e.wave ?? 0,
      g_run: Math.max(0, Number(e.gRun) || 0),
      pool_wave_start: poolStart,
      pool_at_cast: poolCast,
      pool_ratio: poolStart > 0 ? Number((poolCast / poolStart).toFixed(4)) : 0,
      ogre_revive_timer_mutated: TACTIC_GUARDS.ogreReviveTimerMutatedByBurst,
    };
  }

  global.TSF_TACTICS_GUARD = Object.freeze({
    TACTIC_GUARDS,
    calcTradeoffCombo,
    validateRunEntry,
    canSwitchProfileMidRun,
    calcGRunBurstCost,
    buildBurstAuditEvent,
  });
})(typeof window !== "undefined" ? window : globalThis);
// <<<FILE: 02/02 END PART tactics_guard.js |>>>
(() => {
  const canvas = document.getElementById('arenaCanvas');
  const radar = document.getElementById('radarCanvas');
  if (!canvas || !radar) return;
  const ctx = canvas.getContext('2d');
  const rctx = radar.getContext('2d');

  const HERO_CFG = [
    { id: 'paladin', name: 'Паладин', color: '#f5c542', hp: 420, atk: 28, cdBase: 1.0, range: 46, speed: 78 },
    { id: 'beatrice', name: 'Беатрис', color: '#ff6b8b', hp: 310, atk: 44, cdBase: 0.85, range: 54, speed: 94 },
    { id: 'archer', name: 'Лучница', color: '#6ee7b7', hp: 230, atk: 36, cdBase: 0.7, range: 195, speed: 98 },
    { id: 'necromancer', name: 'Некромант', color: '#c084fc', hp: 240, atk: 32, cdBase: 1.25, range: 165, speed: 76 },
    { id: 'julia', name: 'Юлия', color: '#38bdf8', hp: 270, atk: 38, cdBase: 0.9, range: 130, speed: 90 }
  ];

  const state = {
    w: 360,
    h: 520,
    rw: 96,
    rh: 96,
    wave: 1,
    kills: 0,
    heroes: [],
    enemies: [],
    shots: [],
    popups: [],
    lastTime: performance.now()
  };

  function clampEntities() {
    const pad = 16;
    for (const h of state.heroes) {
      h.x = Math.min(Math.max(h.x, pad), Math.max(pad, state.w - pad));
      h.y = Math.min(Math.max(h.y, pad), Math.max(pad, state.h - pad));
    }
    for (const e of state.enemies) {
      e.x = Math.min(Math.max(e.x, pad), Math.max(pad, state.w - pad));
      e.y = Math.min(Math.max(e.y, pad), Math.max(pad, state.h - pad));
    }
  }
  function resize() {
  if (!canvas || !ctx) return;

  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const nextW = Math.max(240, Math.floor(rect.width || canvas.clientWidth || window.innerWidth));
  const nextH = Math.max(260, Math.floor(rect.height || canvas.clientHeight || window.innerHeight * 0.68));

  const targetW = Math.floor(nextW * dpr);
  const targetH = Math.floor(nextH * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  let rw = 96;
  let rh = 96;
  if (radar && rctx) {
    const rrect = radarCanvas.getBoundingClientRect();
    rw = Math.max(72, Math.floor(rrect.width || radarCanvas.clientWidth || 96));
    rh = Math.max(72, Math.floor(rrect.height || radarCanvas.clientHeight || 96));
    const targetRW = Math.floor(rw * dpr);
    const targetRH = Math.floor(rh * dpr);
    if (radar.width !== targetRW || radarCanvas.height !== targetRH) {
      radar.width = targetRW;
      radar.height = targetRH;
    }
    rctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  const prevW = state.w;
  const prevH = state.h;
  state.w = nextW;
  state.h = nextH;
  state.rw = rw;
  state.rh = rh;
  if (state.heroes.length && (prevW !== nextW || prevH !== nextH)) {
    const sx = nextW / Math.max(1, prevW);
    const sy = nextH / Math.max(1, prevH);
    for (const h of state.heroes) { h.x *= sx; h.y *= sy; }
    for (const e of state.enemies) { e.x *= sx; e.y *= sy; }
    clampEntities();
  }
}
  function spawnWave(waveNum) {
    state.enemies = [];
    const count = 14;
    for (let i = 0; i < count; i++) {
      const isOgre = i === count - 1;
      const side = i % 3;
      let x = Math.random() * state.w;
      let y = 24;
      if (side === 1) { x = 18; y = 30 + Math.random() * (state.h * 0.45); }
      if (side === 2) { x = state.w - 18; y = 30 + Math.random() * (state.h * 0.45); }
      const hpBase = (isOgre ? 360 : 95) * (1 + (waveNum - 1) * 0.14);
      state.enemies.push({
        id: 'm_' + waveNum + '_' + i,
        isOgre,
        x, y,
        r: isOgre ? 14 : 8,
        hp: hpBase,
        maxHp: hpBase,
        atk: (isOgre ? 22 : 10) * (1 + (waveNum - 1) * 0.08),
        cd: 0,
        speed: isOgre ? 38 : 54,
        color: isOgre ? '#ef4444' : '#fb923c'
      });
    }
  }

  function initSquad() {
    state.heroes = HERO_CFG.map((cfg, idx) => ({
      ...cfg,
      x: state.w * (0.18 + idx * 0.16),
      y: state.h * 0.78,
      r: 10,
      maxHp: cfg.hp,
      cd: Math.random() * 0.4,
      respawn: 0
    }));
    spawnWave(state.wave);
  }

  function addPopup(x, y, text, color) {
    state.popups.push({ x, y, text, color, life: 0.65 });
  }

  function nearest(from, list) {
    let best = null;
    let bestD = Infinity;
    for (const item of list) {
      if (item.hp <= 0) continue;
      const d = Math.hypot(item.x - from.x, item.y - from.y);
      if (d < bestD) { bestD = d; best = item; }
    }
    return { target: best, dist: bestD };
  }

  function step(dt) {
    const pauseBtn = document.getElementById('pauseBtn');
    if (pauseBtn && pauseBtn.dataset.paused === '1') return;

    const speedBtn = document.getElementById('speedBtn');
    const mult = speedBtn && speedBtn.textContent.includes('2') ? 2 : 1;
    const hdt = dt * mult;

    for (const h of state.heroes) {
      if (h.hp <= 0) {
        h.respawn -= hdt;
        if (h.respawn <= 0) {
          h.hp = h.maxHp;
          h.y = state.h * 0.82;
        }
        continue;
      }
      h.cd -= hdt;
      const { target, dist } = nearest(h, state.enemies);
      if (target) {
        if (dist > h.range * 0.88) {
          const ang = Math.atan2(target.y - h.y, target.x - h.x);
          h.x += Math.cos(ang) * h.speed * hdt;
          h.y += Math.sin(ang) * h.speed * hdt;
        }
        if (dist <= h.range && h.cd <= 0) {
          h.cd = h.range > 110 ? 0.85 : 0.72;
          if (h.range > 110) {
            state.shots.push({ x: h.x, y: h.y, tx: target.x, ty: target.y, target, dmg: h.atk, color: h.color, speed: 360 });
          } else {
            const isExec = h.id === 'beatrice' && target.hp < target.maxHp * 0.25;
            const dmg = isExec ? target.hp : h.atk;
            target.hp -= dmg;
            addPopup(target.x, target.y - 10, isExec ? 'КАЗНЬ' : '-' + Math.round(dmg), isExec ? '#f43f5e' : '#fde047');
          }
        }
      }
    }

    let aliveEnemies = 0;
    for (const e of state.enemies) {
      if (e.hp <= 0) continue;
      aliveEnemies++;
      e.cd -= hdt;
      const { target, dist } = nearest(e, state.heroes);
      if (target) {
        const range = e.r + target.r + 8;
        if (dist > range) {
          const ang = Math.atan2(target.y - e.y, target.x - e.x);
          e.x += Math.cos(ang) * e.speed * hdt;
          e.y += Math.sin(ang) * e.speed * hdt;
        } else if (e.cd <= 0) {
          e.cd = e.isOgre ? 1.4 : 1.05;
          target.hp -= e.atk;
          addPopup(target.x, target.y - 10, '-' + Math.round(e.atk), '#fb7185');
          if (target.hp <= 0) {
            target.hp = 0;
            target.respawn = 5.0;
          }
        }
      }
    }
    for (let i = state.shots.length - 1; i >= 0; i--) {
      const s = state.shots[i];
      const tx = s.target && s.target.hp > 0 ? s.target.x : s.tx;
      const ty = s.target && s.target.hp > 0 ? s.target.y : s.ty;
      const dx = tx - s.x;
      const dy = ty - s.y;
      const d = Math.hypot(dx, dy) || 1;
      const stepDist = s.speed * hdt;
      if (d <= stepDist + 6) {
        if (s.target && s.target.hp > 0) {
          s.target.hp -= s.dmg;
          addPopup(s.target.x, s.target.y - 10, '-' + Math.round(s.dmg), '#fff');
        }
        state.shots.splice(i, 1);
      } else {
        s.x += (dx / d) * stepDist;
        s.y += (dy / d) * stepDist;
      }
    }

    const deadNow = state.enemies.filter(e => e.hp <= 0 && !e._counted);
    if (deadNow.length) {
      deadNow.forEach(e => { e._counted = true; state.kills++; });
      const shards = document.getElementById('shardsLabel');
      if (shards) shards.textContent = 'Осколки: ' + state.kills * 3;
    }
    if (aliveEnemies === 0) {
      state.wave++;
      const wLabel = document.getElementById('waveLabel');
      if (wLabel) wLabel.textContent = 'Волна ' + state.wave;
      spawnWave(state.wave);
    }

    for (let i = state.popups.length - 1; i >= 0; i--) {
      const p = state.popups[i];
      p.y -= 28 * hdt;
      p.life -= hdt;
      if (p.life <= 0) state.popups.splice(i, 1);
    }

    clampEntities();
  }

  function draw() {
    ctx.fillStyle = '#0c0f16';
    ctx.fillRect(0, 0, state.w, state.h);

    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    for (let x = 0; x < state.w; x += 36) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, state.h); ctx.stroke(); }
    for (let y = 0; y < state.h; y += 36) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(state.w, y); ctx.stroke(); }

    for (const e of state.enemies) {
      if (e.hp <= 0) continue;
      ctx.fillStyle = e.color;
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
      ctx.fill();
      const bw = e.r * 2.2;
      ctx.fillStyle = '#1f2937';
      ctx.fillRect(e.x - bw / 2, e.y - e.r - 8, bw, 4);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(e.x - bw / 2, e.y - e.r - 8, bw * Math.max(0, e.hp / e.maxHp), 4);
    }

    for (const h of state.heroes) {
      ctx.globalAlpha = h.hp > 0 ? 1 : 0.3;
      ctx.fillStyle = h.color;
      ctx.beginPath();
      ctx.arc(h.x, h.y, h.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      const bw = 24;
      ctx.fillStyle = '#111827';
      ctx.fillRect(h.x - bw / 2, h.y - h.r - 8, bw, 4);
      ctx.fillStyle = '#22c55e';
      ctx.fillRect(h.x - bw / 2, h.y - h.r - 8, bw * Math.max(0, h.hp / h.maxHp), 4);
    }

    for (const s of state.shots) {
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'center';
    for (const p of state.popups) {
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
    }

    const rw = state.rw;
    const rh = state.rh;
    rctx.fillStyle = '#07090e';
    rctx.fillRect(0, 0, rw, rh);
    for (const e of state.enemies) {
      if (e.hp <= 0) continue;
      rctx.fillStyle = e.isOgre ? '#ef4444' : '#fb923c';
      rctx.fillRect((e.x / state.w) * rw - 1.5, (e.y / state.h) * rh - 1.5, 3, 3);
    }
    for (const h of state.heroes) {
      if (h.hp <= 0) continue;
      rctx.fillStyle = h.color;
      rctx.fillRect((h.x / state.w) * rw - 2, (h.y / state.h) * rh - 2, 4, 4);
    }
  }

  function bindControls() {
    const pauseBtn = document.getElementById('pauseBtn');
    const speedBtn = document.getElementById('speedBtn');
    if (pauseBtn && !pauseBtn._bound) {
      pauseBtn._bound = true;
      pauseBtn.addEventListener('click', () => {
        const paused = pauseBtn.dataset.paused === '1' ? '0' : '1';
        pauseBtn.dataset.paused = paused;
        pauseBtn.textContent = paused === '1' ? 'Старт' : 'Пауза';
      });
    }
    if (speedBtn && !speedBtn._bound) {
      speedBtn._bound = true;
      speedBtn.addEventListener('click', () => {
        speedBtn.textContent = speedBtn.textContent.includes('2') ? '1x' : '2x';
      });
    }
  }

  function loop(now) {
    const dt = Math.min(0.05, (now - state.lastTime) / 1000 || 0.016);
    state.lastTime = now;
    step(dt);
    draw();
    requestAnimationFrame(loop);
  }

  window.addEventListener('resize', resize);
  resize();
  bindControls();
  initSquad();
  requestAnimationFrame(loop);
})();
