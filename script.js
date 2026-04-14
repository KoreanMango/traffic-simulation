/* ============================================================
   script.js — Smart Traffic Intersection Simulator
   Pedestrian phase + timed phase machine
   ============================================================ */

const TRANS_WARN_MS = 1500;
const TRANS_GAP_MS = 600;
const CLEARANCE_MS = 2000;

/* ─────────────────────────────────────────────────────────────
   STATE
───────────────────────────────────────────────────────────── */
const State = {
  ns: 'stop',
  ew: 'go',
  ped: 'stop',
  mode: 'manual',
  transitioning: false,
  phaseTimerId: null,
  timedRunning: false,
  timedStep: null,
  timedPedRequestPending: false,
  timedPedWalkScale: 1,
  manualPedQueued: false,
  phaseStartedAt: 0,
  phaseDurationMs: 0,
  signalTransEndsAt: 0,
  manualPedQueueEndsAt: 0,
  manualPedSequenceActive: false,
  uiPedWalkEndAt: 0,
  uiPedClearanceEndAt: 0,
};

const timeoutIds = [];

function trackTimeout(id) {
  timeoutIds.push(id);
  return id;
}

function clearTrackedTimeouts() {
  while (timeoutIds.length) {
    clearTimeout(timeoutIds.pop());
  }
}

function clearPhaseTimerOnly() {
  if (State.phaseTimerId) {
    clearTimeout(State.phaseTimerId);
    State.phaseTimerId = null;
  }
}

function clearAllSchedules() {
  clearPhaseTimerOnly();
  clearTrackedTimeouts();
}

function $(id) {
  return document.getElementById(id);
}

const nsLights = {
  red: $('ns-red'),
  yellow: $('ns-yellow'),
  green: $('ns-green'),
};

const ewLights = {
  red: $('ew-red'),
  yellow: $('ew-yellow'),
  green: $('ew-green'),
};

const nsStateText = $('ns-state-text');
const ewStateText = $('ew-state-text');
const pedStateText = $('ped-state-text');

const nsTimerBadge = $('ns-timer-badge');
const nsTimerLabel = $('ns-timer-label');
const nsTimerDigits = $('ns-timer-digits');
const nsTimerHint = $('ns-timer-hint');
const ewTimerBadge = $('ew-timer-badge');
const ewTimerLabel = $('ew-timer-label');
const ewTimerDigits = $('ew-timer-digits');
const ewTimerHint = $('ew-timer-hint');
const pedTimerBadge = $('ped-timer-badge');
const pedTimerLabel = $('ped-timer-label');
const pedTimerDigits = $('ped-timer-digits');
const pedTimerHint = $('ped-timer-hint');

const modeSlider = $('mode-slider');
const manualControls = $('manual-controls');
const timedControls = $('timed-controls');
const btnTransition = $('btn-transition');
const btnPedManual = $('btn-ped-request');
const btnPedTimed = $('btn-ped-request-timed');
const btnStartTimed = $('btn-start-timed');
const btnStopTimed = $('btn-stop-timed');
const nsTimeInput = $('ns-time');
const ewTimeInput = $('ew-time');
const pedWalkInput = $('ped-walk-time');
const pedQueueInput = $('ped-queue-time');
const logContainer = $('log-container');
const btnClearLog = $('btn-clear-log');
const labelManual = $('label-manual');
const labelTimed = $('label-timed');

/* ─────────────────────────────────────────────────────────────
   RENDER
───────────────────────────────────────────────────────────── */
function renderLight(lights, stateText, state) {
  lights.red.classList.remove('active');
  lights.yellow.classList.remove('active');
  lights.green.classList.remove('active');

  if (state === 'stop') {
    lights.red.classList.add('active');
    stateText.textContent = 'STOP';
    stateText.style.color = '#ef4444';
  } else if (state === 'warning') {
    lights.yellow.classList.add('active');
    stateText.textContent = 'SLOW';
    stateText.style.color = '#eab308';
  } else {
    lights.green.classList.add('active');
    stateText.textContent = 'GO';
    stateText.style.color = '#22c55e';
  }
}

function renderPed() {
  pedStateText.classList.remove('ped-stop', 'ped-walk', 'ped-clearance');
  if (State.ped === 'walk') {
    pedStateText.textContent = 'WALK';
    pedStateText.classList.add('ped-walk');
  } else if (State.ped === 'clearance') {
    pedStateText.textContent = "DON'T WALK";
    pedStateText.classList.add('ped-clearance');
  } else {
    pedStateText.textContent = "DON'T WALK";
    pedStateText.classList.add('ped-stop');
  }
}

function renderAll() {
  renderLight(nsLights, nsStateText, State.ns);
  renderLight(ewLights, ewStateText, State.ew);
  renderPed();
}

function updateControlsDisabled() {
  const busy = State.transitioning;
  const manual = State.mode === 'manual';
  const timed = State.mode === 'timed';
  btnTransition.disabled = busy || !manual;
  btnPedManual.disabled = busy || !manual;
  btnPedTimed.disabled = busy || !timed || !State.timedRunning;
  btnStartTimed.disabled = (busy && timed) || !timed;
}

/* ─────────────────────────────────────────────────────────────
   LOG
───────────────────────────────────────────────────────────── */
function log(message, type = 'info') {
  const entry = document.createElement('div');
  entry.className = 'log-entry ' + type;

  const now = new Date();
  const timeStr = now.toLocaleTimeString('en-US', { hour12: false });

  entry.innerHTML = '<span class="log-time">[' + timeStr + ']</span>' + message;

  logContainer.prepend(entry);

  while (logContainer.children.length > 80) {
    logContainer.removeChild(logContainer.lastChild);
  }
}

function markPhaseStart(durationMs) {
  State.phaseStartedAt = Date.now();
  State.phaseDurationMs = durationMs;
}

function beginSignalTransition() {
  State.signalTransEndsAt = Date.now() + TRANS_WARN_MS + TRANS_GAP_MS;
}

function endSignalTransition() {
  State.signalTransEndsAt = 0;
}

function ceilSecFromMs(ms) {
  return Math.max(0, Math.ceil(ms / 1000));
}

function phaseGreenRemMs() {
  return Math.max(0, State.phaseDurationMs - (Date.now() - State.phaseStartedAt));
}

function transRemMs() {
  if (!State.signalTransEndsAt) return 0;
  return Math.max(0, State.signalTransEndsAt - Date.now());
}

function vehicleTransSec() {
  return ceilSecFromMs(TRANS_WARN_MS + TRANS_GAP_MS);
}

function nsDurSec() {
  return parseFloat(nsTimeInput.value) || 10;
}

function ewDurSec() {
  return parseFloat(ewTimeInput.value) || 7;
}

function walkSecCfg() {
  return parseFloat(pedWalkInput.value) || 8;
}

function pedClearSecCfg() {
  return ceilSecFromMs(CLEARANCE_MS);
}

function setProTimer(digitsEl, badgeEl, labelEl, hintEl, opt) {
  badgeEl.textContent = opt.badgeText;
  labelEl.textContent = opt.label;
  digitsEl.textContent = opt.digits;
  hintEl.textContent = opt.hint;
  badgeEl.className = 'pro-timer-badge ' + (opt.badgeClass || '');
  digitsEl.className = 'pro-timer-digits font-mono ' + (opt.digitClass || '');
}

function tickProTimers() {
  const trSec = ceilSecFromMs(transRemMs());
  const T = vehicleTransSec();
  const timed = State.mode === 'timed' && State.timedRunning;
  const defer = State.pedDeferToNextWalk;
  const wCfg = walkSecCfg();
  const cCfg = pedClearSecCfg();
  const nsG = ceilSecFromMs(phaseGreenRemMs());

  /* ---------- North–South ---------- */
  if (State.ns === 'warning') {
    setProTimer(nsTimerDigits, nsTimerBadge, nsTimerLabel, nsTimerHint, {
      badgeText: 'SLOW',
      badgeClass: 'timer-amber',
      label: 'Yellow / change',
      digits: String(trSec > 0 ? trSec : 0),
      hint: 'Phase change',
      digitClass: 'digit-amber',
    });
  } else if (State.ns === 'go') {
    let gr = '—';
    let gc = '';
    if (timed && State.timedStep === 'NS_GREEN') {
      gr = String(nsG);
      gc = nsG <= 3 ? 'digit-amber' : 'digit-green';
    }
    setProTimer(nsTimerDigits, nsTimerBadge, nsTimerLabel, nsTimerHint, {
      badgeText: 'GREEN',
      badgeClass: 'timer-green',
      label: 'Go',
      digits: gr,
      hint: gr === '—' ? 'Green hold (manual)' : 'Green time left',
      digitClass: gc || (gr === '—' ? '' : 'digit-green'),
    });
  } else {
    let rr = '—';
    let rc = 'digit-red';
    if (timed) {
      const ewR = ceilSecFromMs(phaseGreenRemMs());
      if (State.timedStep === 'EW_GREEN') {
        rr = String(ewR + T + (defer ? 0 : wCfg + cCfg));
      } else if (State.timedStep === 'EW_CLEAR') {
        rr = String(trSec + (defer ? 0 : wCfg + cCfg));
      } else if (State.timedStep === 'PED' && State.ped === 'walk' && State.uiPedWalkEndAt) {
        rr = String(ceilSecFromMs(State.uiPedWalkEndAt - Date.now()) + cCfg);
      } else if (State.timedStep === 'PED' && State.ped === 'clearance' && State.uiPedClearanceEndAt) {
        rr = String(ceilSecFromMs(State.uiPedClearanceEndAt - Date.now()));
      }
    } else if (State.signalTransEndsAt > Date.now()) {
      rr = String(trSec);
    }
    setProTimer(nsTimerDigits, nsTimerBadge, nsTimerLabel, nsTimerHint, {
      badgeText: 'RED',
      badgeClass: 'timer-red',
      label: 'Stop',
      digits: rr,
      hint: rr === '—' ? 'Until green (manual)' : 'Until green',
      digitClass: rc,
    });
  }

  /* ---------- East–West ---------- */
  if (State.ew === 'warning') {
    setProTimer(ewTimerDigits, ewTimerBadge, ewTimerLabel, ewTimerHint, {
      badgeText: 'SLOW',
      badgeClass: 'timer-amber',
      label: 'Yellow / change',
      digits: String(trSec > 0 ? trSec : 0),
      hint: 'Phase change',
      digitClass: 'digit-amber',
    });
  } else if (State.ew === 'go') {
    let gr = '—';
    let gc = '';
    if (timed && State.timedStep === 'EW_GREEN') {
      const ewGr = ceilSecFromMs(phaseGreenRemMs());
      gr = String(ewGr);
      gc = ewGr <= 3 ? 'digit-amber' : 'digit-green';
    }
    setProTimer(ewTimerDigits, ewTimerBadge, ewTimerLabel, ewTimerHint, {
      badgeText: 'GREEN',
      badgeClass: 'timer-green',
      label: 'Go',
      digits: gr,
      hint: gr === '—' ? 'Green hold (manual)' : 'Green time left',
      digitClass: gc || (gr === '—' ? '' : 'digit-green'),
    });
  } else {
    let rr = '—';
    if (timed) {
      const nsR = ceilSecFromMs(phaseGreenRemMs());
      if (State.timedStep === 'NS_GREEN') {
        rr = String(nsR + T);
      } else if (State.timedStep === 'NS_CLEAR') {
        rr = String(trSec);
      } else if (State.timedStep === 'PED' && State.ped === 'walk' && State.uiPedWalkEndAt) {
        rr = String(
          ceilSecFromMs(State.uiPedWalkEndAt - Date.now()) + cCfg + nsDurSec() + T
        );
      } else if (State.timedStep === 'PED' && State.ped === 'clearance' && State.uiPedClearanceEndAt) {
        rr = String(ceilSecFromMs(State.uiPedClearanceEndAt - Date.now()) + nsDurSec() + T);
      }
    } else if (State.signalTransEndsAt > Date.now()) {
      rr = String(trSec);
    }
    setProTimer(ewTimerDigits, ewTimerBadge, ewTimerLabel, ewTimerHint, {
      badgeText: 'RED',
      badgeClass: 'timer-red',
      label: 'Stop',
      digits: rr,
      hint: rr === '—' ? 'Until green (manual)' : 'Until green',
      digitClass: 'digit-red',
    });
  }

  /* ---------- Pedestrian ---------- */
  if (State.ped === 'walk' && State.uiPedWalkEndAt) {
    const wl = ceilSecFromMs(State.uiPedWalkEndAt - Date.now());
    setProTimer(pedTimerDigits, pedTimerBadge, pedTimerLabel, pedTimerHint, {
      badgeText: 'WALK',
      badgeClass: 'timer-walk',
      label: 'Crossing',
      digits: String(wl),
      hint: 'Walk time left',
      digitClass: wl <= 3 ? 'digit-amber' : 'digit-green',
    });
  } else if (State.ped === 'clearance' && State.uiPedClearanceEndAt) {
    const cl = ceilSecFromMs(State.uiPedClearanceEndAt - Date.now());
    setProTimer(pedTimerDigits, pedTimerBadge, pedTimerLabel, pedTimerHint, {
      badgeText: 'CLEAR',
      badgeClass: 'timer-amber',
      label: "Don't walk",
      digits: String(cl),
      hint: 'Flashing clearance',
      digitClass: 'digit-amber',
    });
  } else {
    let pedR = '—';
    let hint = "Until WALK (incl. yellow/red)";
    if (State.mode === 'manual' && State.manualPedSequenceActive) {
      const now = Date.now();
      if (State.manualPedQueueEndsAt > now) {
        const q = ceilSecFromMs(State.manualPedQueueEndsAt - now);
        pedR = String(q + T);
        hint = "Until WALK (queue + lane change)";
      } else if (State.signalTransEndsAt > now) {
        pedR = String(trSec);
        hint = 'Until WALK (yellow / red)';
      }
    } else if (timed) {
      if (State.timedStep === 'NS_GREEN') {
        pedR = String(nsG + T + ewDurSec() + T);
      } else if (State.timedStep === 'NS_CLEAR') {
        pedR = String(trSec + ewDurSec() + T);
      } else if (State.timedStep === 'EW_GREEN') {
        if (defer) {
          pedR = String(ceilSecFromMs(phaseGreenRemMs()) + T + nsDurSec() + T + ewDurSec() + T);
          hint = 'Until WALK (next cycle)';
        } else {
          pedR = String(ceilSecFromMs(phaseGreenRemMs()) + T);
          hint = 'Until WALK (incl. yellow/red)';
        }
      } else if (State.timedStep === 'EW_CLEAR') {
        if (defer) {
          pedR = String(trSec + nsDurSec() + T + ewDurSec() + T);
          hint = 'Until WALK (next cycle)';
        } else {
          pedR = String(trSec);
          hint = 'Until WALK (yellow / red)';
        }
      }
    }
    setProTimer(pedTimerDigits, pedTimerBadge, pedTimerLabel, pedTimerHint, {
      badgeText: "DON'T WALK",
      badgeClass: 'timer-red',
      label: 'Stop',
      digits: pedR,
      hint: hint,
      digitClass: pedR === '—' ? '' : 'digit-red',
    });
  }
}

setInterval(tickProTimers, 200);
tickProTimers();

/* ─────────────────────────────────────────────────────────────
   VEHICLE TRANSITIONS
───────────────────────────────────────────────────────────── */
function runSwapGreenDirection(callback) {
  if (State.transitioning) return;
  if (State.ns === 'warning' || State.ew === 'warning') {
    log('Wait — transition already in progress', 'warning');
    return;
  }
  if (State.ns !== 'go' && State.ew !== 'go') {
    log('No active green to swap', 'warning');
    if (typeof callback === 'function') callback();
    return;
  }

  State.transitioning = true;
  updateControlsDisabled();

  const activeIsNS = State.ns === 'go';
  if (State.timedRunning) {
    State.timedStep = activeIsNS ? 'NS_CLEAR' : 'EW_CLEAR';
  }
  beginSignalTransition();

  const activeLane = activeIsNS ? 'N–S' : 'E–W';
  const waitingLane = activeIsNS ? 'E–W' : 'N–S';

  log('🔄 Transition — ' + activeLane + ' → WARNING', 'warning');

  if (activeIsNS) {
    State.ns = 'warning';
  } else {
    State.ew = 'warning';
  }
  renderAll();

  trackTimeout(setTimeout(function () {
    log('🛑 ' + activeLane + ' → STOP', 'danger');

    if (activeIsNS) {
      State.ns = 'stop';
    } else {
      State.ew = 'stop';
    }
    renderAll();

    trackTimeout(setTimeout(function () {
      log('✅ ' + waitingLane + ' → GO', 'success');

      if (activeIsNS) {
        State.ew = 'go';
      } else {
        State.ns = 'go';
      }
      renderAll();

      State.transitioning = false;
      endSignalTransition();
      updateControlsDisabled();

      if (typeof callback === 'function') {
        callback();
      } else if (State.mode === 'manual' && State.manualPedQueued) {
        State.manualPedQueued = false;
        runManualPedestrianSequence();
      }
    }, TRANS_GAP_MS));
  }, TRANS_WARN_MS));
}

function runStopActiveGoOnly(callback, opts) {
  const keepLock = opts && opts.keepLock;

  if (!keepLock && State.transitioning) return;

  if (State.ns === 'warning' || State.ew === 'warning') {
    log('Cannot clear — light in warning state', 'warning');
    return;
  }

  if (State.ns !== 'go' && State.ew !== 'go') {
    if (typeof callback === 'function') callback();
    return;
  }

  const activeIsNS = State.ns === 'go';
  const activeLane = activeIsNS ? 'N–S' : 'E–W';

  State.transitioning = true;
  updateControlsDisabled();
  beginSignalTransition();

  log('🔄 ' + activeLane + ' → WARNING (clearing intersection)', 'warning');

  if (activeIsNS) {
    State.ns = 'warning';
  } else {
    State.ew = 'warning';
  }
  renderAll();

  trackTimeout(setTimeout(function () {
    log('🛑 ' + activeLane + ' → STOP', 'danger');
    if (activeIsNS) {
      State.ns = 'stop';
    } else {
      State.ew = 'stop';
    }
    renderAll();

    trackTimeout(setTimeout(function () {
      endSignalTransition();
      if (!keepLock) {
        State.transitioning = false;
        updateControlsDisabled();
      }
      if (typeof callback === 'function') {
        callback();
      }
    }, TRANS_GAP_MS));
  }, TRANS_WARN_MS));
}

/* ─────────────────────────────────────────────────────────────
   MANUAL PEDESTRIAN
───────────────────────────────────────────────────────────── */
function runManualPedestrianSequence() {
  if (State.mode !== 'manual') return;
  if (State.ns === 'warning' || State.ew === 'warning') {
    log('🚶 Pedestrian request ignored (lights changing)', 'warning');
    return;
  }

  State.transitioning = true;
  updateControlsDisabled();

  const snapshot = { ns: State.ns, ew: State.ew };
  const queueSec = parseFloat(pedQueueInput.value) || 0;
  if (queueSec < 0) {
    State.transitioning = false;
    updateControlsDisabled();
    return;
  }

  State.manualPedSequenceActive = true;
  log('🕐 Pedestrian queue / clearance — ' + queueSec + 's', 'info');

  State.manualPedQueueEndsAt = Date.now() + queueSec * 1000;

  trackTimeout(setTimeout(function runAfterPedQueue() {
    State.manualPedQueueEndsAt = 0;
    runStopActiveGoOnly(function () {
      const w = parseFloat(pedWalkInput.value) || 8;
      State.uiPedWalkEndAt = Date.now() + w * 1000;
      State.ped = 'walk';
      renderPed();
      log('🚶 WALK (manual)', 'success');

      trackTimeout(setTimeout(function () {
        State.uiPedWalkEndAt = 0;
        State.uiPedClearanceEndAt = Date.now() + CLEARANCE_MS;
        State.ped = 'clearance';
        renderPed();
        log("🚸 DON'T WALK — clearance (flashing)", 'warning');

        trackTimeout(setTimeout(function () {
          State.uiPedClearanceEndAt = 0;
          State.ped = 'stop';
          State.ns = snapshot.ns;
          State.ew = snapshot.ew;
          renderAll();
          log('↩ Restored vehicle lights to pre-request state', 'info');

          State.manualPedSequenceActive = false;
          State.transitioning = false;
          updateControlsDisabled();

          if (State.manualPedQueued) {
            State.manualPedQueued = false;
            runManualPedestrianSequence();
          }
        }, CLEARANCE_MS));
      }, w * 1000));
    }, { keepLock: true });
  }, queueSec * 1000));
}

function requestManualPed() {
  if (State.mode !== 'manual') return;
  if (State.transitioning) {
    if (State.manualPedQueued) {
      log('Already have a queued pedestrian request', 'warning');
      return;
    }
    State.manualPedQueued = true;
    log('🚶 Pedestrian request queued after current transition', 'info');
    return;
  }
  runManualPedestrianSequence();
}

/* ─────────────────────────────────────────────────────────────
   TIMED PED + PHASE MACHINE
───────────────────────────────────────────────────────────── */
function onTimedPedRequest() {
  if (State.mode !== 'timed' || !State.timedRunning) {
    log('Start timed mode to queue a pedestrian request', 'warning');
    return;
  }
  if (State.timedStep !== 'NS_GREEN' && State.timedStep !== 'EW_GREEN') {
    log('🚶 Pedestrian request ignored (not in a vehicle green phase)', 'info');
    return;
  }

  State.timedPedRequestPending = true;
  if (State.timedStep === 'EW_GREEN') {
    State.timedPedWalkScale = 1;
    log(
      '🚶 Pedestrian request recorded — after this E–W green ends, walk runs for the full configured time',
      'success'
    );
  } else {
    State.timedPedWalkScale = 0.5;
    log(
      '🚶 Pedestrian request recorded — half walk after N–S ends (yellow/red), before E–W goes green',
      'info'
    );
  }
}

function runTimedPedWalk(done) {
  const w = parseFloat(pedWalkInput.value) || 8;
  State.ped = 'walk';
  renderPed();

  trackTimeout(setTimeout(function () {
    State.uiPedWalkEndAt = 0;
    State.uiPedClearanceEndAt = Date.now() + CLEARANCE_MS;
    State.ped = 'clearance';
    renderPed();
    log("🚸 DON'T WALK — clearance (flashing)", 'warning');

    trackTimeout(setTimeout(function () {
      State.uiPedClearanceEndAt = 0;
      State.ped = 'stop';
      renderPed();
      if (typeof done === 'function') {
        done();
      }
    }, CLEARANCE_MS));
  }, w * 1000));
}

function runTimedPedWalk(done) {
  const base = parseFloat(pedWalkInput.value) || 8;
  let w = base;
  if (State.timedPedRequestPending && State.timedPedWalkScale === 1) {
    log('🚶 WALK (timed) — ' + w + 's (full — requested during E–W)', 'success');
    State.timedPedRequestPending = false;
    State.timedPedWalkScale = 1;
  } else {
    if (State.timedPedRequestPending) {
      State.timedPedRequestPending = false;
      State.timedPedWalkScale = 1;
    }
    log('🚶 WALK (timed) — ' + w + 's', 'success');
  }

  runTimedPedWalkCore(w, done);
}

function finishEwPhaseAndPed() {
  if (State.mode !== 'timed' || !State.timedRunning) return;

  State.timedStep = 'PED';
  State.transitioning = true;
  updateControlsDisabled();

  runTimedPedWalk(function () {
    if (State.mode !== 'timed' || !State.timedRunning) {
      State.transitioning = false;
      updateControlsDisabled();
      return;
    }
    State.ns = 'go';
    State.ew = 'stop';
    renderAll();
    log('✅ N–S → GO (after walk)', 'success');
    State.transitioning = false;
    updateControlsDisabled();
    scheduleTimedNsGreen();
  });
}

function scheduleTimedEwGreen() {
  if (State.mode !== 'timed' || !State.timedRunning) return;

  State.timedStep = 'EW_GREEN';
  const ewSeconds = parseFloat(ewTimeInput.value) || 7;
  markPhaseStart(ewSeconds * 1000);

  clearPhaseTimerOnly();
  State.phaseTimerId = setTimeout(function () {
    State.phaseTimerId = null;
    if (State.mode !== 'timed' || !State.timedRunning) return;

    State.timedStep = 'EW_CLEAR';
    runStopActiveGoOnly(function () {
      finishEwPhaseAndPed();
    });
  }, ewSeconds * 1000);
}

function scheduleTimedNsGreen() {
  if (State.mode !== 'timed' || !State.timedRunning) return;

  State.timedStep = 'NS_GREEN';
  const nsSeconds = parseFloat(nsTimeInput.value) || 10;
  markPhaseStart(nsSeconds * 1000);

  clearPhaseTimerOnly();
  State.phaseTimerId = setTimeout(function () {
    State.phaseTimerId = null;
    if (State.mode !== 'timed' || !State.timedRunning) return;

    const halfBeforeEw =
      State.timedPedRequestPending && State.timedPedWalkScale === 0.5;

    if (halfBeforeEw) {
      State.timedPedRequestPending = false;
      State.timedPedWalkScale = 1;
      log('🚶 Half pedestrian phase — after N–S clear, before E–W green', 'info');

      runStopActiveGoOnly(function () {
        if (State.mode !== 'timed' || !State.timedRunning) return;

        State.timedStep = 'PED';
        State.transitioning = true;
        updateControlsDisabled();

        const base = parseFloat(pedWalkInput.value) || 8;
        const half = Math.max(1, Math.round((base * 0.5) * 10) / 10);
        log('🚶 WALK (timed) — ' + half + 's (half — before E–W)', 'success');

        runTimedPedWalkCore(half, function () {
          if (State.mode !== 'timed' || !State.timedRunning) {
            State.transitioning = false;
            updateControlsDisabled();
            return;
          }
          State.ns = 'stop';
          State.ew = 'go';
          renderAll();
          log('✅ E–W → GO (after half ped)', 'success');
          State.transitioning = false;
          updateControlsDisabled();
          scheduleTimedEwGreen();
        });
      });
      return;
    }

    runSwapGreenDirection(function () {
      if (State.mode !== 'timed' || !State.timedRunning) return;
      scheduleTimedEwGreen();
    });
  }, nsSeconds * 1000);
}

function startTimedMode() {
  const nsSeconds = parseFloat(nsTimeInput.value) || 10;
  const ewSeconds = parseFloat(ewTimeInput.value) || 7;
  const walkSec = parseFloat(pedWalkInput.value) || 8;

  clearAllSchedules();
  State.transitioning = false;
  State.timedPedRequestPending = false;
  State.timedPedWalkScale = 1;
  State.manualPedQueued = false;
  State.ped = 'stop';
  endSignalTransition();
  State.manualPedQueueEndsAt = 0;
  State.manualPedSequenceActive = false;
  State.uiPedWalkEndAt = 0;
  State.uiPedClearanceEndAt = 0;
  State.timedRunning = true;

  log('⏱ Timed mode — N–S: ' + nsSeconds + 's | E–W: ' + ewSeconds + 's | Walk: ' + walkSec + 's', 'info');

  State.ns = 'go';
  State.ew = 'stop';
  renderAll();
  log('✅ N–S → GO (starting)', 'success');

  scheduleTimedNsGreen();
  updateControlsDisabled();
}

function stopTimedMode() {
  clearAllSchedules();
  State.phaseTimerId = null;
  State.timedRunning = false;
  State.timedStep = null;
  State.transitioning = false;
  State.timedPedRequestPending = false;
  State.timedPedWalkScale = 1;
  State.ped = 'stop';
  endSignalTransition();
  State.manualPedQueueEndsAt = 0;
  State.manualPedSequenceActive = false;
  State.uiPedWalkEndAt = 0;
  State.uiPedClearanceEndAt = 0;
  renderPed();
  updateControlsDisabled();
  log('⏹ Timed mode stopped', 'warning');
}

/* ─────────────────────────────────────────────────────────────
   EVENT LISTENERS
───────────────────────────────────────────────────────────── */
btnTransition.addEventListener('click', function () {
  runSwapGreenDirection();
});

btnPedManual.addEventListener('click', requestManualPed);
btnPedTimed.addEventListener('click', onTimedPedRequest);

btnStartTimed.addEventListener('click', function () {
  stopTimedMode();
  startTimedMode();
  saveSettings();
});

btnStopTimed.addEventListener('click', function () {
  stopTimedMode();
});

modeSlider.addEventListener('input', function () {
  const isTimed = modeSlider.value === '1';

  if (isTimed) {
    clearAllSchedules();
    State.transitioning = false;
    State.manualPedQueued = false;
    State.ped = 'stop';
    endSignalTransition();
    State.manualPedQueueEndsAt = 0;
    State.manualPedSequenceActive = false;
    State.uiPedWalkEndAt = 0;
    State.uiPedClearanceEndAt = 0;
    renderPed();
    State.mode = 'timed';
    manualControls.classList.add('hidden');
    timedControls.classList.remove('hidden');
    labelManual.classList.remove('active-label');
    labelTimed.classList.add('active-label');
    log('🔀 Switched to TIMED mode', 'info');
  } else {
    State.mode = 'manual';
    stopTimedMode();
    timedControls.classList.add('hidden');
    manualControls.classList.remove('hidden');
    labelTimed.classList.remove('active-label');
    labelManual.classList.add('active-label');
    log('🔀 Switched to MANUAL mode', 'info');
  }
  updateControlsDisabled();
});

btnClearLog.addEventListener('click', function () {
  logContainer.innerHTML = '';
});

/* ─────────────────────────────────────────────────────────────
   INIT
───────────────────────────────────────────────────────────── */
renderAll();
updateControlsDisabled();
log('🚦 Traffic Simulator initialized', 'info');
log('N–S: STOP | E–W: GO', 'success');
loadSettings();




function saveSettings() {
  const settings = {
    mode: modeSlider.value,
    nsTime: nsTimeInput.value,
    ewTime: ewTimeInput.value,
    pedWalkTime: pedWalkInput.value,
    pedQueueTime: pedQueueInput.value,
  };

  localStorage.setItem('trafficSimSettings', JSON.stringify(settings));
}

function loadSettings() {
  const raw = localStorage.getItem('trafficSimSettings');
  if (raw === null) {
    return;
  }

  try {
    const settings = JSON.parse(raw);

    if (settings.mode != null) modeSlider.value = String(settings.mode);
    if (settings.nsTime != null) nsTimeInput.value = String(settings.nsTime);
    if (settings.ewTime != null) ewTimeInput.value = String(settings.ewTime);
    if (settings.pedWalkTime != null) pedWalkInput.value = String(settings.pedWalkTime);
    if (settings.pedQueueTime != null) pedQueueInput.value = String(settings.pedQueueTime);
  } catch (err) {
    log('Failed to load saved settings (invalid data)', 'warning');
  }
}
