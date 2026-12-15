import { useEffect, useState } from 'react';
import { businessClock } from '../lib/businessClock';
import { syncBusinessClock } from '../lib/syncBusinessClock';

export default function ServerTimeGate({ children }) {
  const [ready, setReady] = useState(businessClock.isReady());
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    async function synchronize() {
      if (active) { setBusy(true); setError(''); }
      try {
        await syncBusinessClock();
        if (active) setReady(true);
      } catch (failure) {
        if (!active) return;
        const message = failure?.message || '';
        setError(/get_business_time_v92/i.test(message) && /schema cache|find|exist/i.test(message)
          ? 'Shop time setup is missing. Run migration 092_server_business_time.sql in Retail Supabase, then try again.'
          : 'Could not check shop time. Check the internet connection and try again.');
      } finally { if (active) setBusy(false); }
    }
    const resume = () => { if (document.visibilityState === 'visible') synchronize(); };
    synchronize();
    const interval = window.setInterval(synchronize, 5 * 60 * 1000);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', synchronize);
    return () => {
      active = false; window.clearInterval(interval);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', synchronize);
    };
  }, [attempt]);

  if (ready) return children;
  return <div className="security-screen"><div className="security-card" role="status">
    {busy && <span className="app-spinner saving-spinner" aria-hidden="true" />}
    <h1>{busy ? 'Checking shop time…' : 'Cannot check shop time'}</h1>
    <p>Getting the correct date and time for Sri Lanka.</p>
    {error && <div className="error-box" role="alert">{error}</div>}
    {!busy && <button type="button" className="primary-button" onClick={() => setAttempt((value) => value + 1)}>Try Again</button>}
  </div></div>;
}
