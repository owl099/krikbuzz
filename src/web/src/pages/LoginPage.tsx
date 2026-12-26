import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth-context.js';
import { apiFetch, ApiError } from '../lib/api.js';

type Mode = 'signup' | 'login';

interface AuthResponse {
  token: string;
  user: { id: string; email: string; name: string; role: 'fan' | 'admin' };
}

export function LoginPage() {
  const [mode, setMode] = useState<Mode>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();
  const { from, chosen } = (useLocation().state as { from?: string; chosen?: boolean } | null) ?? {};

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const path = mode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
      const body = mode === 'signup' ? { name, email, password } : { email, password };
      const data = await apiFetch<AuthResponse>(path, { method: 'POST', body });
      login(data);
      const sentHere = from !== undefined && !chosen;
      navigate(data.user.role === 'admin' && !sentHere ? '/admin' : (from ?? '/'));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="mx-auto flex h-full max-w-[390px] lg:max-w-[480px] flex-col overflow-hidden font-mukta text-[15px] leading-[1.4] text-white"
      style={{ background: 'linear-gradient(165deg, #052630 0%, #0F5C69 85%)' }}
    >
      <header className="relative h-[330px] flex-none overflow-hidden">
        <svg aria-hidden="true" width="430" height="430" viewBox="0 0 300 300" className="absolute left-[60px] top-[-120px]">
          <defs>
            <linearGradient id="ball-grad" x1="0.15" y1="0.1" x2="0.85" y2="0.9">
              <stop offset="0" stopColor="#B8384A" />
              <stop offset="1" stopColor="#4E0F20" />
            </linearGradient>
          </defs>
          <circle cx="150" cy="150" r="150" fill="url(#ball-grad)" />
          <path d="M88 14C140 90 140 210 88 286" fill="none" stroke="#E08A94" strokeWidth="2" />
          <path
            d="M78 18C130 92 130 208 78 282M98 10C150 88 150 212 98 290"
            fill="none"
            stroke="#F3D9DD"
            strokeWidth="7"
            strokeDasharray="2.5 8"
            opacity="0.75"
          />
        </svg>
        <h1 className="absolute bottom-5 left-6 m-0 font-khand text-[64px] font-bold leading-[0.88]">
          Krikbuzz
          <br />
          Live
        </h1>
      </header>

      <p className="mx-6 mb-[22px] flex-none text-[18px] leading-[1.35]">
        Every ball in under a second. Call the next over before it&rsquo;s bowled.
      </p>

      <main className="flex flex-1 flex-col gap-3.5 rounded-t-panel bg-white px-6 py-5 text-ink">
        <div className="grid grid-cols-2 gap-1 rounded-btn bg-soft p-1" role="tablist" aria-label="Sign up or log in">
          {(['signup', 'login'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => {
                setMode(m);
                setError(null);
              }}
              className={`h-11 rounded-[9px] border-0 font-mukta text-[16px] font-bold ${
                mode === m ? 'bg-ink text-white' : 'bg-transparent text-ink'
              }`}
            >
              {m === 'signup' ? 'Sign up' : 'Log in'}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5" noValidate>
          {mode === 'signup' && (
            <label htmlFor="nm" className="flex flex-col gap-1 font-semibold">
              Name
              <input
                id="nm"
                type="text"
                autoComplete="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Shown in chat and on the leaderboard"
                className="h-[50px] w-full rounded-input border-[1.5px] border-[#74878C] px-3.5 font-mukta text-[16px] font-normal text-ink"
              />
            </label>
          )}
          <label htmlFor="em" className="flex flex-col gap-1 font-semibold">
            Email
            <input
              id="em"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="h-[50px] w-full rounded-input border-[1.5px] border-[#74878C] px-3.5 font-mukta text-[16px] font-normal text-ink"
            />
          </label>
          <label htmlFor="pw" className="flex flex-col gap-1 font-semibold">
            Password
            <input
              id="pw"
              type="password"
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              required
              minLength={mode === 'signup' ? 8 : undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              className="h-[50px] w-full rounded-input border-[1.5px] border-[#74878C] px-3.5 font-mukta text-[16px] font-normal text-ink"
            />
          </label>

          {error && (
            <p role="alert" className="font-mukta text-[14px] font-semibold text-wicket">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex h-[52px] items-center justify-center rounded-btn border-0 bg-champagne px-5 font-khand text-[23px] font-bold leading-none text-ink disabled:opacity-60"
          >
            {submitting ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Log in'}
          </button>
        </form>
      </main>
    </div>
  );
}
