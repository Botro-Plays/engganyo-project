'use client';

import { useState, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Eye, EyeOff, Loader2, ArrowRight, CheckCircle2 } from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { useGoogleReCaptcha } from 'react-google-recaptcha-v3';
import ReCAPTCHA from 'react-google-recaptcha';
import { useRecaptcha } from '@/app/providers';

import { apiClient, getApiErrorMessage } from '@/lib/api';
import { markNewSignup } from '@/lib/auth-next';
import type { ApiResponse, User } from '@/types';
import { useAuthStore } from '@/store/auth.store';

const registerSchema = z.object({
  email: z.string().email('Please enter a valid email'),
  username: z
    .string()
    .min(3, 'Username must be at least 3 characters')
    .max(20, 'Username must be 20 characters or less')
    .regex(/^[a-zA-Z0-9_]+$/, 'Username can only contain letters, numbers, and underscores'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .regex(/[A-Z]/, 'Must contain at least one uppercase letter')
    .regex(/[0-9]/, 'Must contain at least one number'),
  referralCode: z.string().optional(),
  recaptchaToken: z.string().optional(),
});

type RegisterFormData = z.infer<typeof registerSchema>;

interface RegisterResponse {
  user: User;
  accessToken: string;
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div>Loading...</div>}>
      <RegisterPageInner />
    </Suspense>
  );
}

function RegisterPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { setUser, setAccessToken } = useAuthStore();
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [recaptchaToken, setRecaptchaToken] = useState<string | null>(null);
  
  // v3 hook
  const v3Recaptcha = useGoogleReCaptcha();
  // v2/v3 context
  const { enabled, version, v2SiteKey } = useRecaptcha();

  const defaultReferralCode = searchParams.get('ref') ?? '';

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<RegisterFormData>({
    resolver: zodResolver(registerSchema),
    defaultValues: { referralCode: defaultReferralCode },
  });

  const password = watch('password', '');

  const passwordChecks = [
    { label: 'At least 8 characters', valid: password.length >= 8 },
    { label: 'One uppercase letter', valid: /[A-Z]/.test(password) },
    { label: 'One number', valid: /[0-9]/.test(password) },
  ];

  const registerMutation = useMutation({
    mutationFn: async (data: RegisterFormData) => {
      const response = await apiClient.post<ApiResponse<RegisterResponse>>('auth/register', data);
      return response.data.data;
    },
    onSuccess: (data) => {
      // Fresh signup: flag it so the post-login redirect sends this account to
      // the dashboard tour first; any pending deep link resumes after the tour.
      markNewSignup();
      if (data.user.status === 'PENDING_VERIFICATION') {
        router.push(`/checkemail?email=${encodeURIComponent(data.user.email)}`);
        return;
      }
      setUser(data.user);
      setAccessToken(data.accessToken);
      router.push('/dashboard?welcome=1');
    },
    onError: (error) => {
      setServerError(getApiErrorMessage(error));
    },
  });

  const onSubmit = async (data: RegisterFormData) => {
    setServerError(null);

    // Generate reCAPTCHA token based on version and enabled status
    if (enabled) {
      if (version === 'v2') {
        // v2: use the checkbox token
        if (!recaptchaToken) {
          setServerError('Please complete the reCAPTCHA checkbox');
          return;
        }
        data.recaptchaToken = recaptchaToken;
      } else if (version === 'v3') {
        // v3: use invisible execution
        if (v3Recaptcha?.executeRecaptcha) {
          try {
            const token = await v3Recaptcha.executeRecaptcha('register');
            if (!token) {
              setServerError('reCAPTCHA verification failed. Please try again.');
              return;
            }
            data.recaptchaToken = token;
          } catch (error) {
            setServerError('reCAPTCHA verification failed. Please try again.');
            return;
          }
        }
      }
    }

    registerMutation.mutate(data);
  };

  return (
    <div className="w-full max-w-md">
      <div className="card-glass rounded-2xl p-8">
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-sc-text mb-2">Create your account</h1>
          <p className="text-sc-muted text-sm">
            Start growing your audience today. Free forever.
          </p>
        </div>

        {serverError && (
          <div className="mb-6 px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
            {serverError}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
          {/* Email */}
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-sc-text mb-1.5">Email</label>
            <input
              {...register('email')}
              id="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              className="w-full bg-surface-hover border border-surface-border rounded-lg px-4 py-2.5 text-sc-text placeholder-sc-dim text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent transition-all"
            />
            {errors.email && (
              <p className="mt-1.5 text-xs text-red-400">{errors.email.message}</p>
            )}
          </div>

          {/* Username */}
          <div>
            <label htmlFor="username" className="block text-sm font-medium text-sc-text mb-1.5">Username</label>
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-sc-dim text-sm">@</span>
              <input
                {...register('username')}
                id="username"
                type="text"
                autoComplete="username"
                placeholder="yourcreatorname"
                className="w-full bg-surface-hover border border-surface-border rounded-lg pl-8 pr-4 py-2.5 text-sc-text placeholder-sc-dim text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent transition-all"
              />
            </div>
            {errors.username && (
              <p className="mt-1.5 text-xs text-red-400">{errors.username.message}</p>
            )}
          </div>

          {/* Password */}
          <div>
            <label htmlFor="password" className="block text-sm font-medium text-sc-text mb-1.5">Password</label>
            <div className="relative">
              <input
                {...register('password')}
                id="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="••••••••"
                className="w-full bg-surface-hover border border-surface-border rounded-lg px-4 py-2.5 pr-10 text-sc-text placeholder-sc-dim text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent transition-all"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-sc-dim hover:text-sc-text transition-colors"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            {/* Password requirements */}
            {password.length > 0 && (
              <div className="mt-2 space-y-1">
                {passwordChecks.map((check) => (
                  <div key={check.label} className="flex items-center gap-2 text-xs">
                    <CheckCircle2
                      className={`w-3.5 h-3.5 ${check.valid ? 'text-green-400' : 'text-sc-dim'}`}
                    />
                    <span className={check.valid ? 'text-sc-muted' : 'text-sc-dim'}>
                      {check.label}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Referral code (optional) */}
          <div>
            <label className="block text-sm font-medium text-sc-text mb-1.5">
              Referral code{' '}
              <span className="text-sc-dim font-normal">(optional)</span>
            </label>
            <input
              {...register('referralCode')}
              type="text"
              placeholder="FRIEND123"
              className="w-full bg-surface-hover border border-surface-border rounded-lg px-4 py-2.5 text-sc-text placeholder-sc-dim text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent transition-all uppercase"
            />
          </div>

          {/* reCAPTCHA v2 checkbox */}
          {enabled && version === 'v2' && v2SiteKey && (
            <div className="flex justify-center mb-4">
              <ReCAPTCHA
                sitekey={v2SiteKey}
                onChange={(token: string | null) => setRecaptchaToken(token)}
                onExpired={() => setRecaptchaToken(null)}
              />
            </div>
          )}

          {/* Terms */}
          <p className="text-xs text-sc-dim">
            By creating an account, you agree to our{' '}
            <Link href="/terms" className="text-sc-muted hover:text-sc-text transition-colors">
              Terms of Service
            </Link>{' '}
            and{' '}
            <Link href="/privacy" className="text-sc-muted hover:text-sc-text transition-colors">
              Privacy Policy
            </Link>
            .
          </p>

          {/* Submit */}
          <button
            type="submit"
            disabled={registerMutation.isPending}
            className="w-full flex items-center justify-center gap-2 bg-brand-500 hover:bg-brand-600 disabled:opacity-60 disabled:cursor-not-allowed text-sc-text font-medium py-2.5 rounded-lg transition-all"
          >
            {registerMutation.isPending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <>
                Create account
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-sc-dim">
          Already have an account?{' '}
          <Link href="/login" className="text-brand-400 hover:text-brand-300 transition-colors">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
