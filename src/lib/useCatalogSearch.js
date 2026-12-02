import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabaseClient';
import { catalogSearchArgs, createLatestRequest } from './catalogSearch';

export function useCatalogSearch(options = {}) {
  const args = catalogSearchArgs(options);
  const key = JSON.stringify(args);
  const enabled = options.enabled !== false;
  const latestKey = useRef(key);
  latestKey.current = key;
  const requests = useRef(null);
  if (!requests.current) requests.current = createLatestRequest();
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState({ key: '', rows: [], loading: false, error: '' });
  const reload = useCallback(() => {
    requests.current.cancel();
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    const request = requests.current.start();
    if (!enabled) {
      setResult({ key, rows: [], loading: false, error: '' });
      return () => requests.current.cancel();
    }
    setResult({ key, rows: [], loading: true, error: '' });
    const timer = window.setTimeout(async () => {
      try {
        const { data, error } = await supabase.rpc('search_catalog_v90', JSON.parse(key)).abortSignal(request.signal);
        if (!request.isCurrent() || latestKey.current !== key) return;
        if (error) throw error;
        setResult({ key, rows: Array.isArray(data) ? data : [], loading: false, error: '' });
      } catch (error) {
        if (!request.isCurrent() || latestKey.current !== key) return;
        const message = error?.message || 'Product search could not be loaded. Try again.';
        setResult({ key, rows: [], loading: false, error: /search_catalog_v90|schema cache|could not find the function/i.test(message)
          ? 'Run migration 090_intelligent_product_search.sql in Retail Supabase to enable product search.' : message });
      }
    }, 180);
    return () => { window.clearTimeout(timer); requests.current.cancel(); };
  }, [key, enabled, revision]);

  return {
    rows: enabled && result.key === key ? result.rows : [],
    loading: enabled && (result.key !== key || result.loading),
    error: result.key === key ? result.error : '',
    reload
  };
}
