import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CricketBall } from '../components/CricketBall.js';
import { HeaderPill, PILL } from '../components/HeaderPill.js';
import { LaptopPage } from '../components/LaptopPage.js';
import { useIsLaptop } from '../lib/useIsLaptop.js';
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
  const isLaptop = useIsLaptop();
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

  // On a phone it grows past the screen and the page scrolls. Never clip it here: the ball clips itself.
  const page = (
    <div
      className="mx-auto flex min-h-full w-full flex-col lg:h-full lg:overflow-hidden font-mukta text-[15px] leading-[1.4] text-white lg:grid lg:min-h-0 lg:max-w-none lg:flex-1 lg:grid-cols-[minmax(0,1fr)_460px] lg:grid-rows-[1fr_auto] lg:rounded-panel"
      style={{ background: 'linear-gradient(165deg, #052630 0%, #0F5C69 85%)' }}
    >
      <header className="relative h-[116px] flex-none lg:h-auto lg:min-h-[330px]">
        <CricketBall size={430} className="left-[60px] top-[-120px] sm:-right-[100px] sm:left-auto lg:right-10" />
        {!isLaptop && (
          <div className="relative z-10 flex items-center justify-between px-side-5 pt-3">
            <Link to="/" className={`${PILL} bg-peacock-deep text-white no-underline`}>
              Back to live
            </Link>
            <HeaderPill guestLink={false} />
          </div>
        )}
        <h1 className="absolute bottom-2 left-side-6 m-0 font-khand text-[44px] font-bold leading-[0.88] lg:bottom-5 lg:text-[64px]">
          Krikbuzz <br className="hidden lg:inline" />
          Live
        </h1>
      </header>

      <p className="mx-side-6 mb-3 mt-2.5 flex-none text-[16px] leading-[1.35] lg:col-start-1 lg:mb-[22px] lg:mt-0 lg:text-[18px]">
        Every ball in under a second. Call the next over before it&rsquo;s bowled.
      </p>

      <main className="flex flex-1 flex-col gap-3.5 rounded-t-panel bg-white px-side-6 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5 text-ink lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:justify-center lg:overflow-y-auto lg:rounded-none lg:px-10">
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
  return isLaptop ? <LaptopPage guestLink={false}>{page}</LaptopPage> : page;
}
