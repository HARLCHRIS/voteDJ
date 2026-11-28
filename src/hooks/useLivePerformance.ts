'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AsyncState, LiveStatusPayload } from '@/types';

const POLL_INTERVAL_MS = 3000;
const FETCH_TIMEOUT_MS = 5000;
const MAX_SILENT_FAILURES = 3;

/**
 * Hook public qui interroge l'endpoint `/api/live-status`
 * toutes les 3 secondes pour afficher le DJ actuellement sur scène (< 5 s).
 * Force un contournement strict du cache mobile/BFCache et resynchronise au retour au premier plan.
 */
export function useLivePerformance(initialData?: LiveStatusPayload | null) {
  const [state, setState] = useState<AsyncState<LiveStatusPayload>>({
    status: initialData ? 'success' : 'loading',
    data: initialData ?? null,
    error: null,
  });
  const consecutiveFailuresRef = useRef(0);
  const inFlightRef = useRef(false);
  const requestSeqRef = useRef(0);
  const latestAppliedSeqRef = useRef(0);

  const fetchLiveStatus = useCallback(async (silent = false) => {
    if (inFlightRef.current && silent) {
      return;
    }
    inFlightRef.current = true;
    const seq = ++requestSeqRef.current;

    if (!silent) {
      consecutiveFailuresRef.current = 0;
      setState((prev) => ({ ...prev, status: 'loading', error: null }));
    }

    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId =
      controller && typeof window !== 'undefined'
        ? window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
        : null;

    try {
      const response = await fetch(`/api/live-status?_t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
        },
        signal: controller?.signal,
      });

      if (!response.ok) {
        throw new Error('Impossible de récupérer l’état du direct.');
      }

      const payload = (await response.json()) as LiveStatusPayload;
      consecutiveFailuresRef.current = 0;

      if (seq < latestAppliedSeqRef.current) {
        return;
      }
      latestAppliedSeqRef.current = seq;

      setState({
        status: 'success',
        data: payload,
        error: null,
      });
    } catch (err) {
      consecutiveFailuresRef.current += 1;
      const shouldSurfaceError =
        !silent || consecutiveFailuresRef.current >= MAX_SILENT_FAILURES;

      setState((prev) => ({
        status: prev.data && !shouldSurfaceError ? 'success' : 'error',
        data: shouldSurfaceError ? null : prev.data,
        error:
          err instanceof Error
            ? err.message
            : 'Erreur réseau lors de la synchronisation du direct.',
      }));
    } finally {
      if (timeoutId !== null && typeof window !== 'undefined') {
        window.clearTimeout(timeoutId);
      }
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!initialData) {
      void fetchLiveStatus(false);
    }

    const triggerImmediateSync = () => {
      if (document.visibilityState === 'visible') {
        void fetchLiveStatus(true);
      }
    };

    const intervalId = window.setInterval(triggerImmediateSync, POLL_INTERVAL_MS);

    const handlePageShow = () => {
      void fetchLiveStatus(true);
    };

    document.addEventListener('visibilitychange', triggerImmediateSync);
    window.addEventListener('focus', triggerImmediateSync);
    window.addEventListener('online', triggerImmediateSync);
    window.addEventListener('pageshow', handlePageShow);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', triggerImmediateSync);
      window.removeEventListener('focus', triggerImmediateSync);
      window.removeEventListener('online', triggerImmediateSync);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, [fetchLiveStatus, initialData]);

  return {
    ...state,
    refresh: () => fetchLiveStatus(false),
  };
}

