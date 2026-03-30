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

  log('🕐 Pedestrian queue / clearance — ' + queueSec + 's', 'info');

  trackTimeout(setTimeout(function runAfterPedQueue() {
    runStopActiveGoOnly(function () {
      const w = parseFloat(pedWalkInput.value) || 8;
      State.ped = 'walk';
      renderPed();
      log('🚶 WALK (manual)', 'success');

      trackTimeout(setTimeout(function () {
        State.ped = 'clearance';
        renderPed();
        log("🚸 DON'T WALK — clearance (flashing)", 'warning');

        trackTimeout(setTimeout(function () {
          State.ped = 'stop';
          State.ns = snapshot.ns;
          State.ew = snapshot.ew;
          renderAll();
          log('↩ Restored vehicle lights to pre-request state', 'info');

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

function runTimedPedWalkCore(wSec, done) {
  const w = Math.max(1, Math.round(wSec * 10) / 10);
  State.ped = 'walk';
  renderPed();

  trackTimeout(setTimeout(function () {
    State.ped = 'clearance';
    renderPed();
    log("🚸 DON'T WALK — clearance (flashing)", 'warning');

    trackTimeout(setTimeout(function () {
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
