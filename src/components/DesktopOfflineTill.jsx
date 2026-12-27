import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { businessClock } from '../lib/businessClock';
import { syncBusinessClock } from '../lib/syncBusinessClock';
import './desktopOfflineTill.css';

function errorText(error) {
  return String(error?.message || error).replace(/^Error invoking remote method .*?: (?:Error: )?/, '');
}

export function isDesktopConnectionError(error) {
  return /failed to fetch|fetch failed|network(?: error|error| request failed)|timed?\s*out|timeout|aborterror|err_(?:connection|internet|name_not_resolved)/i.test(errorText(error));
}

export default function DesktopOfflineTill({ children }) {
  const api = window.offlineTill;
  const [state, setState] = useState(null);
  const [connected, setConnected] = useState(null);
  const [checking, setChecking] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [staff, setStaff] = useState(null);
  const staffId = staff?.role === 'admin' ? staff.id : null;
  const current = useRef({ staffId, connected });
  current.current = { staffId, connected };
  const pendingSync = useRef(null);
  const lastCatalogue = useRef(-Infinity);
  const lastClockSync = useRef(-Infinity);

  const refresh = useCallback(async () => {
    const status = await api.status();
    if (!businessClock.isReady() && status.shopTime) businessClock.synchronize(status.shopTime);
    setState(status);
    return status;
  }, [api]);

  const checkConnection = useCallback(async () => {
    if (!navigator.onLine) {
      setConnected(false);
      setChecking(false);
      return;
    }
    try {
      await syncBusinessClock();
      lastClockSync.current = performance.now();
      setConnected(navigator.onLine);
    } catch (failure) {
      setConnected(false);
      if (!isDesktopConnectionError(failure)) setError(errorText(failure));
    } finally {
      setChecking(false);
    }
  }, []);

  const updateCatalogue = useCallback(async (pin) => {
    const { data, error: authError } = await supabase.auth.getSession();
    if (authError) throw authError;
    if (!data.session) throw new Error('Sign in as owner to sync this PC.');
    const updated = await api.refreshCatalogue(data.session.access_token, pin);
    lastCatalogue.current = performance.now();
    setState(updated);
    return updated;
  }, [api]);

  const sync = useCallback((force = false) => {
    if (pendingSync.current) return pendingSync.current;
    if (!current.current.connected || !current.current.staffId) return Promise.resolve();
    const operator = current.current.staffId;
    pendingSync.current = (async () => {
      try {
        const status = await refresh();
        if (!status.configured || status.operator !== operator) return;
        if (!status.unlocked) await updateCatalogue();
        let sale = await api.next();
        let posted = false;
        if (sale || force) setSyncing(true);
        while (sale && sale.operator === current.current.staffId && current.current.connected && navigator.onLine) {
          const { data, error: postError } = await supabase.rpc('post_offline_cash_sale_v98', { p_sale: sale })
            .abortSignal(AbortSignal.timeout(5000));
          if (postError) {
            if (['P0001', '22003', '22P02', '23514'].includes(postError.code) && !/owner PIN first|authorized offline till/i.test(postError.message)) {
              await api.issue(sale.id, errorText(postError));
            }
            throw postError;
          }
          await api.synced(sale.id, data);
          posted = true;
          sale = await api.next();
        }
        if (current.current.staffId === operator && current.current.connected
          && (posted || (force && status.unlocked) || performance.now() - lastCatalogue.current >= 60000)) {
          await updateCatalogue();
        }
        if (force || posted) setError('');
      } catch (failure) {
        if (isDesktopConnectionError(failure)) setConnected(false);
        else if (force) setError(errorText(failure));
      } finally {
        setSyncing(false);
        await refresh().catch((failure) => setError(errorText(failure)));
      }
    })().finally(() => { pendingSync.current = null; });
    return pendingSync.current;
  }, [api, refresh, updateCatalogue]);

  const lock = useCallback(async () => {
    current.current.staffId = null;
    await api.lock();
    await refresh();
  }, [api, refresh]);
  const reportOffline = useCallback(() => setConnected(false), []);

  useEffect(() => {
    refresh().catch((failure) => setError(errorText(failure)));
    checkConnection();
    const offline = () => setConnected(false);
    const timer = window.setInterval(() => {
      refresh().catch((failure) => setError(errorText(failure)));
      if (!current.current.connected || performance.now() - lastClockSync.current >= 60000) checkConnection();
      else sync();
    }, 12000);
    let lastTouch = -Infinity;
    const activity = () => {
      if (performance.now() - lastTouch < 5000) return;
      lastTouch = performance.now();
      api.touch().catch(() => {});
    };
    window.addEventListener('online', checkConnection);
    window.addEventListener('offline', offline);
    window.addEventListener('pointerdown', activity);
    window.addEventListener('keydown', activity);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', checkConnection);
      window.removeEventListener('offline', offline);
      window.removeEventListener('pointerdown', activity);
      window.removeEventListener('keydown', activity);
    };
  }, [api, checkConnection, refresh, sync]);

  useEffect(() => { if (connected && staffId) sync(true); }, [connected, staffId, sync]);

  async function save(id, basket) {
    const saved = await api.saveSale(id, basket);
    // Once SQLite commits, a sync error must never turn a successful cash receipt into a failed sale.
    await Promise.allSettled([refresh(), sync()]);
    return await api.getSale(id).catch(() => null) || saved;
  }

  return children({ api, state, connected, checking, syncing, error, setStaff, lock, sync, save, checkConnection,
    reportOffline,
    prepare: (pin) => updateCatalogue(pin),
    unlock: async (pin) => {
      await api.unlock(pin);
      await refresh();
    }
  });
}

export function OfflineTillPin({ title, label, onSubmit, onCancel, children }) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try { await onSubmit(pin); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); setPin(''); }
  }

  return <form className="offline-till-pin" onSubmit={submit}>
    <h3>{title}</h3>
    {children}
    {error && <div role="alert" className="error-box">{error}</div>}
    <label>{label}<input type="password" inputMode="numeric" autoComplete="off" minLength={8} maxLength={12}
      value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, ''))} required autoFocus /></label>
    <div className="modal-actions">
      {onCancel && <button type="button" className="secondary-button" onClick={onCancel} disabled={busy}>Cancel</button>}
      <button className="primary-button" disabled={busy}>{busy ? 'Please wait…' : title}</button>
    </div>
  </form>;
}
