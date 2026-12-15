import { createClient } from '@supabase/supabase-js';
import { businessClock } from './businessClock';

let client;
let pending;

export function syncBusinessClock() {
  if (pending) return pending;
  // This read-only public clock must also work before login, or when the POS's
  // stored JWT is expired. It never reads/persists the owner's auth session.
  client ||= createClient(import.meta.env.VITE_SUPABASE_URL || '', import.meta.env.VITE_SUPABASE_ANON_KEY || '', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'shop-public-clock-v92' }
  });
  pending = (async () => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    const startedAt = performance.now();
    try {
      const { data, error } = await client.rpc('get_business_time_v92').abortSignal(controller.signal);
      if (error) throw error;
      businessClock.synchronize(data?.server_time, startedAt, performance.now());
    } finally { window.clearTimeout(timeout); }
  })().finally(() => { pending = null; });
  return pending;
}
