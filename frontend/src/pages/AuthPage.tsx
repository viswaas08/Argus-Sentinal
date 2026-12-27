import React, { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { isFirebaseConfigured } from '../lib/firebase';
import { ArgusLogo } from '../components/ui/ArgusLogo';
import type { WorkspaceType } from '../types/tenant';

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { user, loading, signIn, signInWithGoogle, register } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [plan, setPlan] = useState<WorkspaceType>('individual');
  const [orgName, setOrgName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!loading && user) {
    return <Navigate to="/app" replace />;
  }

  const persistWorkspacePreference = (workspaceType: WorkspaceType) => {
    try {
      window.sessionStorage.setItem('argus_preferred_workspace_type', workspaceType);
    } catch {
      // Ignore storage restriction
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      persistWorkspacePreference(plan);
      if (mode === 'login') {
        await signIn(email, password);
      } else {
        await register(email, password, displayName, plan, orgName);
      }
      navigate('/app');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setSubmitting(true);
    try {
      persistWorkspacePreference(plan);
      await signInWithGoogle(plan, orgName);
      navigate('/app');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F7FA] px-4 py-12 text-[#182230]">
      <div className="mx-auto grid max-w-5xl grid-cols-1 items-start gap-8 lg:grid-cols-12">
        {/* Left editorial context column */}
        <div className="lg:col-span-5 space-y-4 pt-4">
          <Link to="/" className="inline-flex items-center gap-2.5">
            <ArgusLogo className="h-8 w-8" />
            <span className="font-display text-lg font-bold text-[#182230]">Argus Sentinel</span>
          </Link>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[#263238]">
            {mode === 'login' ? 'Sign in to your workspace' : 'Create your Argus account'}
          </h1>
          <p className="text-sm leading-relaxed text-[#717171]">
            Access local-first fleet monitoring, advisory AI incident explanations, and
            human-approved recovery controls for your Individual or Organization workspace.
          </p>
        </div>

        {/* Right form card */}
        <div className="lg:col-span-7 rounded-xl border border-[#E5E7EB] bg-white p-6 shadow-xs sm:p-8">
          {!isFirebaseConfigured && (
            <div className="mb-4 rounded-md border border-[#B7791F]/30 bg-[#B7791F]/10 p-3 text-xs text-[#B7791F]">
              Firebase environment variables are not configured. Copy <code>.env.example</code> to{' '}
              <code>.env</code> with your Firebase project keys.
            </div>
          )}

          {error && (
            <div className="mb-4 rounded-md border border-[#C44747]/30 bg-[#C44747]/10 p-3 text-sm text-[#C44747]">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-[#667085]">
                Workspace Type (Individual or Organization) *
              </label>
              <div className="mt-1 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPlan('individual')}
                  className={`rounded-md border px-3 py-2 text-sm font-medium transition ${
                    plan === 'individual'
                      ? 'border-[#4CAF4F] bg-[#4CAF4F] text-white'
                      : 'border-[#E5E7EB] bg-[#F5F7FA] text-[#717171] hover:text-[#263238]'
                  }`}
                >
                  Individual
                </button>
                <button
                  type="button"
                  onClick={() => setPlan('organization')}
                  className={`rounded-md border px-3 py-2 text-sm font-medium transition ${
                    plan === 'organization'
                      ? 'border-[#4CAF4F] bg-[#4CAF4F] text-white'
                      : 'border-[#E5E7EB] bg-[#F5F7FA] text-[#717171] hover:text-[#263238]'
                  }`}
                >
                  Organization
                </button>
              </div>
              <p className="mt-1 text-[11px] text-[#667085]">
                {plan === 'individual'
                  ? 'Routes to your Individual owner workspace.'
                  : 'Routes to your Organization workspace where admins manage members, roles, and per-system staff access.'}
              </p>
            </div>

            {mode === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#667085]">Full Name</label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="mt-1 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-sm text-[#182230] focus:border-[#344B67] focus:outline-none"
                    placeholder="Jane Doe"
                  />
                </div>

                {plan === 'organization' && (
                  <div>
                    <label className="block text-xs font-medium text-[#667085]">
                      Organization Name
                    </label>
                    <input
                      type="text"
                      required
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                      className="mt-1 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-sm text-[#182230] focus:border-[#344B67] focus:outline-none"
                      placeholder="Acme Infrastructure"
                    />
                  </div>
                )}
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-[#667085]">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-sm text-[#182230] focus:border-[#344B67] focus:outline-none"
                placeholder="operator@company.com"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#667085]">Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2 text-sm text-[#182230] focus:border-[#344B67] focus:outline-none"
                placeholder="••••••••"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-md bg-[#344B67] py-2.5 text-sm font-semibold text-white hover:bg-[#2a3d54] disabled:opacity-50"
            >
              {submitting ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}
            </button>
          </form>

          <div className="my-5 flex items-center gap-3 text-xs text-[#667085]">
            <div className="h-px flex-1 bg-[#E4E7EC]" />
            <span>OR</span>
            <div className="h-px flex-1 bg-[#E4E7EC]" />
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={handleGoogleSignIn}
            className="w-full rounded-md border border-[#E4E7EC] bg-white py-2.5 text-sm font-medium text-[#182230] hover:bg-[#F5F7FA] disabled:opacity-50"
          >
            Continue with Google
          </button>

          <p className="mt-6 text-center text-xs text-[#667085]">
            {mode === 'login' ? (
              <>
                New to Argus Sentinel?{' '}
                <Link to="/register" className="font-semibold text-[#4CAF4F] hover:underline">
                  Create an account
                </Link>
              </>
            ) : (
              <>
                Already have an account?{' '}
                <Link to="/login" className="font-semibold text-[#4CAF4F] hover:underline">
                  Sign in
                </Link>
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
