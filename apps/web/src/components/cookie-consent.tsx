'use client';

import { useState, useEffect, useRef } from 'react';
import { Cookie } from 'lucide-react';
import Link from 'next/link';

const CONSENT_KEY = 'cookie-consent';

type ConsentChoice = 'all' | 'essential' | null;

export function useCookieConsent(): ConsentChoice {
  const [choice, setChoice] = useState<ConsentChoice>(null);

  useEffect(() => {
    const stored = localStorage.getItem(CONSENT_KEY);
    if (stored === 'all' || stored === 'essential') {
      setChoice(stored);
    }
  }, []);

  return choice;
}

export function CookieConsentBanner() {
  const [visible, setVisible] = useState(false);

  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const stored = localStorage.getItem(CONSENT_KEY);
    if (!stored) setVisible(true);
  }, []);

  // Publish the bar's height so scroll areas can keep content clear of it.
  useEffect(() => {
    if (!visible) return;
    const el = barRef.current;
    const root = document.documentElement;
    const apply = () => root.style.setProperty('--consent-bar-h', `${el?.offsetHeight ?? 0}px`);
    apply();
    window.addEventListener('resize', apply);
    return () => {
      window.removeEventListener('resize', apply);
      root.style.removeProperty('--consent-bar-h');
    };
  }, [visible]);

  const handleChoice = (choice: 'all' | 'essential') => {
    localStorage.setItem(CONSENT_KEY, choice);
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <div ref={barRef} className="fixed bottom-0 left-0 right-0 z-[60] border-t border-[#2E4A8C] bg-[#121C38] shadow-2xl">
      <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 sm:pr-20 lg:px-8 lg:pr-24">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <Cookie className="mt-0.5 h-5 w-5 shrink-0 text-brand-400" />
            <div>
              <p className="text-sm font-medium text-sc-text">
                We use cookies
              </p>
              <p className="mt-1 text-xs leading-relaxed text-sc-muted max-w-xl">
                This site uses cookies to keep you signed in, analyze traffic, and improve your experience.{' '}
                <Link
                  href="/privacy"
                  className="text-brand-400 hover:text-brand-300 underline underline-offset-2 transition-colors"
                >
                  Privacy Policy
                </Link>
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => handleChoice('essential')}
              className="rounded-md border border-[#2E4A8C] bg-transparent px-4 py-2 text-xs font-medium text-sc-text transition-colors hover:bg-[#1B2650] hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 focus:ring-offset-[#121C38]"
            >
              Essential Only
            </button>
            <button
              type="button"
              onClick={() => handleChoice('all')}
              className="rounded-md bg-brand-500 px-4 py-2 text-xs font-medium text-sc-text transition-colors hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 focus:ring-offset-[#121C38]"
            >
              Accept All
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CookieConsentSettings() {
  const [choice, setChoice] = useState<ConsentChoice>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const stored = localStorage.getItem(CONSENT_KEY);
    if (stored === 'all' || stored === 'essential') {
      setChoice(stored);
    }
  }, []);

  const handleReset = () => {
    localStorage.removeItem(CONSENT_KEY);
    setChoice(null);
    window.dispatchEvent(new Event('storage'));
  };

  if (!mounted) return null;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-medium text-sc-text">Cookie Preferences</h3>
          <p className="mt-1 text-xs text-sc-muted">
            Your current choice:{' '}
            <span className="font-medium text-sc-text">
              {choice === 'all' && 'Accept All'}
              {choice === 'essential' && 'Essential Only'}
              {choice === null && 'Not set'}
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={handleReset}
          className="rounded-md border border-[#2E4A8C] bg-transparent px-3 py-1.5 text-xs font-medium text-sc-text transition-colors hover:bg-[#1B2650] hover:text-sc-text focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 focus:ring-offset-[#050918]"
        >
          Reset Choice
        </button>
      </div>
      <p className="text-xs text-sc-dim">
        Resetting will show the banner again on your next visit.
      </p>
    </div>
  );
}
