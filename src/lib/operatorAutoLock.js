const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'input'];
const RENEW_INTERVAL_MS = 45000;
const RENEW_RETRY_MS = 5000;
const RENEW_TIMEOUT_MS = 8000;

export function listenForOperatorActivity(target, onActivity) {
  const handleActivity = (event) => {
    if (event.isTrusted) onActivity();
  };
  for (const event of ACTIVITY_EVENTS) {
    target.addEventListener(event, handleActivity, { capture: true, passive: true });
  }
  return () => {
    for (const event of ACTIVITY_EVENTS) target.removeEventListener(event, handleActivity, true);
  };
}

export function startOperatorAutoLock({ target, idleMs, renew, onIdle, onSessionEnded, now = () => performance.now() }) {
  let lastActivityAt = now();
  let lastConfirmedAt = lastActivityAt;
  let nextRenewalAt = lastActivityAt;
  let activityToSend = false;
  let pendingRequest = null;
  let stopped = false;

  async function renewSession(sentAt) {
    const request = new AbortController();
    pendingRequest = request;
    activityToSend = false;
    const timeout = target.setTimeout(() => request.abort(), RENEW_TIMEOUT_MS);
    let result;
    try {
      result = await renew(request.signal);
    } catch (error) {
      result = { error };
    } finally {
      target.clearTimeout(timeout);
      pendingRequest = null;
    }
    if (stopped) return;

    const { error, status } = result;
    if (error && (status === 401 || status === 403 || /^POS is locked\b/i.test(error.message || ''))) {
      finish(onSessionEnded);
      return;
    }
    if (error) {
      activityToSend = true;
      nextRenewalAt = now() + RENEW_RETRY_MS;
    } else {
      lastConfirmedAt = sentAt;
      nextRenewalAt = sentAt + RENEW_INTERVAL_MS;
    }
  }

  function checkLock(time) {
    if (stopped) return true;
    if (time - lastActivityAt >= idleMs) finish(onIdle);
    else if (renew && time - lastConfirmedAt >= idleMs) finish(onSessionEnded);
    return stopped;
  }

  function tick(time = now()) {
    if (checkLock(time)) return;
    if (renew && activityToSend && !pendingRequest && time >= nextRenewalAt
      && time - lastActivityAt <= RENEW_INTERVAL_MS) renewSession(time);
  }

  function finish(action) {
    stop();
    action();
  }

  const stopListening = listenForOperatorActivity(target, () => {
    const time = now();
    if (checkLock(time)) return;
    lastActivityAt = time;
    activityToSend = true;
    tick(time);
  });
  const interval = target.setInterval(() => tick(), 1000);

  function stop() {
    stopped = true;
    target.clearInterval(interval);
    stopListening();
    pendingRequest?.abort();
  }

  return stop;
}
