import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Cpu,
  Lock,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { ArgusLogo } from '../components/ui/ArgusLogo';

const CAPABILITIES = [
  {
    icon: Cpu,
    title: 'Local-First Rust Agent',
    description:
      'Lightweight native Windows & Linux background service with SQLite storage, hardware/process/service monitoring, and offline autonomy.',
  },
  {
    icon: RefreshCw,
    title: 'Hybrid Cloud Sync',
    description:
      'Immediate upload for critical incidents and recovery results; lightweight 2-minute heartbeats and configurable 2-hour telemetry summaries.',
  },
  {
    icon: ShieldCheck,
    title: 'Deterministic 7-Stage Recovery',
    description:
      'Human-approved capability execution with allowlists, idempotent command dispatch, and 30-second continuous post-restart verification.',
  },
  {
    icon: Activity,
    title: 'Advisory Root-Cause AI',
    description:
      'Server-side AdaptationLabs AI summarizes incident evidence and trends without ever directly executing or approving host commands.',
  },
];

export function LandingPage() {
  return (
    <div className="min-h-screen bg-[#0F1115] text-slate-100">
      <header className="border-b border-[#262B36] bg-[#161920]">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <ArgusLogo className="h-9 w-9" />
            <div>
              <span className="text-lg font-bold tracking-tight text-slate-100">Argus Sentinel</span>
              <span className="ml-2 rounded-md border border-orange-500/30 bg-orange-500/10 px-2 py-0.5 text-[11px] font-semibold text-[#F97316]">
                2.0
              </span>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Link
              to="/login"
              className="rounded-md px-4 py-2 text-sm font-medium text-slate-300 hover:bg-[#1E222B] hover:text-white"
            >
              Sign In
            </Link>
            <Link
              to="/register"
              className="inline-flex items-center gap-1.5 rounded-md bg-[#F97316] px-4 py-2 text-sm font-semibold text-white hover:bg-[#EA580C]"
            >
              Get Started <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </header>

      <section className="border-b border-[#262B36] py-20">
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-6 lg:grid-cols-2">
          <div>
            <span className="inline-flex items-center gap-2 rounded-md border border-orange-500/30 bg-orange-500/10 px-3 py-1 text-xs font-semibold text-[#F97316]">
              <Server className="h-3.5 w-3.5" /> Local-First Distributed Infrastructure Control Plane
            </span>
            <h1 className="mt-5 text-4xl font-bold leading-tight tracking-tight text-slate-100 sm:text-5xl">
              Autonomous local monitoring with{' '}
              <span className="text-[#F97316]">human-approved recovery</span>.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-slate-400">
              Monitor Windows and Linux hosts with a native Rust background service. Detect service
              failures locally, sync critical incidents immediately, and verify every approved
              recovery across your entire fleet.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                to="/register"
                className="inline-flex items-center gap-2 rounded-md bg-[#F97316] px-6 py-3 text-sm font-semibold text-white hover:bg-[#EA580C]"
              >
                Launch Workspace <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/login"
                className="inline-flex items-center gap-2 rounded-md border border-[#262B36] bg-[#161920] px-6 py-3 text-sm font-semibold text-slate-200 hover:bg-[#1E222B]"
              >
                <Terminal className="h-4 w-4 text-[#F97316]" /> Fleet Console
              </Link>
            </div>
          </div>

          <div className="rounded-xl border border-[#262B36] bg-[#161920] p-6">
            <div className="flex items-center justify-between border-b border-[#262B36] pb-4">
              <span className="text-sm font-semibold text-slate-100">Architecture Guarantees</span>
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-400">
                <Lock className="h-3 w-3" /> Zero Inbound Ports
              </span>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-4 text-sm">
              <div className="rounded-lg border border-[#262B36] bg-[#0F1115] p-3.5">
                <dt className="text-xs text-slate-400">Metrics Sampling</dt>
                <dd className="mt-1 font-bold text-slate-100">15s Local SQLite</dd>
              </div>
              <div className="rounded-lg border border-[#262B36] bg-[#0F1115] p-3.5">
                <dt className="text-xs text-slate-400">Critical Incidents</dt>
                <dd className="mt-1 font-bold text-[#F97316]">Immediate Sync</dd>
              </div>
              <div className="rounded-lg border border-[#262B36] bg-[#0F1115] p-3.5">
                <dt className="text-xs text-slate-400">Routine Telemetry</dt>
                <dd className="mt-1 font-bold text-slate-100">2h Summaries</dd>
              </div>
              <div className="rounded-lg border border-[#262B36] bg-[#0F1115] p-3.5">
                <dt className="text-xs text-slate-400">Recovery Proof</dt>
                <dd className="mt-1 font-bold text-emerald-400">30s Verification</dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      <section className="py-16">
        <div className="mx-auto max-w-6xl px-6">
          <div className="text-center">
            <h2 className="text-2xl font-bold text-slate-100 sm:text-3xl">
              Built for real production hosts
            </h2>
            <p className="mt-2 text-sm text-slate-400">
              Every component operates deterministically offline and converges cleanly with the cloud.
            </p>
          </div>
          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {CAPABILITIES.map((cap) => {
              const Icon = cap.icon;
              return (
                <div
                  key={cap.title}
                  className="rounded-xl border border-[#262B36] bg-[#161920] p-6 transition hover:border-orange-500/40"
                >
                  <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-orange-500/15 text-[#F97316]">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-slate-100">{cap.title}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-slate-400">{cap.description}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <footer className="border-t border-[#262B36] bg-[#161920] py-8 text-xs text-slate-400">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6">
          <span className="font-semibold text-slate-200">Argus Sentinel 2.0</span>
          <span>Local-First Rust Agent · Firebase Control Plane · Human-Approved Recovery</span>
        </div>
      </footer>
    </div>
  );
}
