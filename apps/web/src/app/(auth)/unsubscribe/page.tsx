'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, XCircle, Loader2, MailX } from 'lucide-react';
import { apiClient, getApiErrorMessage } from '@/lib/api';

export default function UnsubscribePage() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <UnsubscribePageInner />
    </Suspense>
  );
}

function UnsubscribePageInner() {
  const token = useSearchParams().get('token') ?? '';
  const [status, setStatus] = useState<'idle' | 'working' | 'done' | 'error'>(token ? 'idle' : 'error');
  const [errorMsg, setErrorMsg] = useState(token ? '' : 'This unsubscribe link is missing its token.');

  const confirm = async () => {
    setStatus('working');
    try {
      await apiClient.post('email/unsubscribe', { token }, { skipRetry: true });
      setStatus('done');
    } catch (err) {
      setErrorMsg(getApiErrorMessage(err));
      setStatus('error');
    }
  };

  return (
    <div className="w-full max-w-md">
      <div className="card-glass rounded-2xl p-8 text-center">
        {status === 'done' ? (
          <>
            <CheckCircle2 className="w-10 h-10 text-green-400 mx-auto mb-4" />
            <h1 className="text-xl font-bold text-sc-text mb-2">You are unsubscribed</h1>
            <p className="text-sc-muted text-sm mb-6">
              We will stop sending you promotional emails. Account emails, like sign-in codes and password
              resets, will still reach you. You can turn promotional emails back on in Settings.
            </p>
            <Link href="/" className="text-brand-400 hover:text-brand-300 text-sm font-medium">
              Back to Engganyo
            </Link>
          </>
        ) : status === 'error' ? (
          <>
            <XCircle className="w-10 h-10 text-red-400 mx-auto mb-4" />
            <h1 className="text-xl font-bold text-sc-text mb-2">We could not unsubscribe you</h1>
            <p className="text-sc-muted text-sm mb-6">{errorMsg}</p>
            <Link href="/settings/notifications" className="text-brand-400 hover:text-brand-300 text-sm font-medium">
              Manage email settings
            </Link>
          </>
        ) : (
          <>
            <MailX className="w-10 h-10 text-brand-400 mx-auto mb-4" />
            <h1 className="text-xl font-bold text-sc-text mb-2">Unsubscribe from promotional emails?</h1>
            <p className="text-sc-muted text-sm mb-6">
              You will stop getting invites and offers. Account emails such as sign-in codes and password
              resets are not affected.
            </p>
            <button
              onClick={() => void confirm()}
              disabled={status === 'working'}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-brand-500 hover:bg-brand-400 text-white text-sm font-medium transition-colors disabled:opacity-60"
            >
              {status === 'working' && <Loader2 className="w-4 h-4 animate-spin" />}
              Unsubscribe
            </button>
          </>
        )}
      </div>
    </div>
  );
}
