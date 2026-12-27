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
    <div className="min-h-screen bg-[#FFFFFF] text-[#263238]">
      {/* Header */}
      <header className="border-b border-[#E5E7EB] bg-[#FFFFFF]">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <ArgusLogo className="h-9 w-9" />
            <div>
              <span className="text-lg font-bold tracking-tight text-[#263238]">Argus Sentinel</span>
              <span className="ml-2 rounded-full bg-[#E8F5E9] px-2 py-0.5 text-[11px] font-semibold text-[#2E7D32]">
                2.0
              </span>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Link
              to="/login"
              className="rounded-md px-4 py-2 text-sm font-medium text-[#4CAF4F] hover:bg-[#E8F5E9]"
            >
              Sign In
            </Link>
            <Link
              to="/register"
              className="inline-flex items-center gap-1.5 rounded-md bg-[#4CAF4F] px-4 py-2 text-sm font-semibold text-white hover:bg-[#43A047]"
            >
              Get Started <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="bg-[#F5F7FA] py-20">
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-6 lg:grid-cols-2">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full bg-[#E8F5E9] px-3 py-1 text-xs font-semibold text-[#2E7D32]">
              <Server className="h-3.5 w-3.5" /> Local-First Distributed Infrastructure Control Plane
            </span>
            <h1 className="mt-5 text-4xl font-bold leading-tight tracking-tight text-[#263238] sm:text-5xl">
              Autonomous local monitoring with{' '}
              <span className="text-[#4CAF4F]">human-approved recovery</span>.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-[#717171]">
              Monitor Windows and Linux hosts with a native Rust background service. Detect service
              failures locally, sync critical incidents immediately, and verify every approved
              recovery across your entire fleet.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                to="/register"
                className="inline-flex items-center gap-2 rounded-md bg-[#4CAF4F] px-6 py-3 text-sm font-semibold text-white hover:bg-[#43A047]"
              >
                Launch Workspace <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/login"
                className="inline-flex items-center gap-2 rounded-md border border-[#E5E7EB] bg-[#FFFFFF] px-6 py-3 text-sm font-semibold text-[#263238] hover:bg-[#F5F7FA]"
              >
                <Terminal className="h-4 w-4 text-[#4CAF4F]" /> Fleet Console
              </Link>
            </div>
          </div>

          <div className="rounded-2xl border border-[#E5E7EB] bg-[#FFFFFF] p-6 shadow-sm">
            <div className="flex items-center justify-between border-b border-[#E5E7EB] pb-4">
              <span className="text-sm font-semibold text-[#263238]">Architecture Guarantees</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#E8F5E9] px-2.5 py-0.5 text-xs font-medium text-[#2E7D32]">
                <Lock className="h-3 w-3" /> Zero Inbound Ports
              </span>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-4 text-sm">
              <div className="rounded-lg bg-[#F5F7FA] p-3.5">
                <dt className="text-xs text-[#717171]">Metrics Sampling</dt>
                <dd className="mt-1 font-bold text-[#263238]">15s Local SQLite</dd>
              </div>
              <div className="rounded-lg bg-[#F5F7FA] p-3.5">
                <dt className="text-xs text-[#717171]">Critical Incidents</dt>
                <dd className="mt-1 font-bold text-[#4CAF4F]">Immediate Sync</dd>
              </div>
              <div className="rounded-lg bg-[#F5F7FA] p-3.5">
                <dt className="text-xs text-[#717171]">Routine Telemetry</dt>
                <dd className="mt-1 font-bold text-[#263238]">2h Summaries</dd>
              </div>
              <div className="rounded-lg bg-[#F5F7FA] p-3.5">
                <dt className="text-xs text-[#717171]">Recovery Proof</dt>
                <dd className="mt-1 font-bold text-[#4CAF4F]">30s Verification</dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      {/* Capabilities */}
      <section className="py-16">
        <div className="mx-auto max-w-6xl px-6">
          <div className="text-center">
            <h2 className="text-2xl font-bold text-[#263238] sm:text-3xl">
              Built for real production hosts
            </h2>
            <p className="mt-2 text-sm text-[#717171]">
              Every component operates deterministically offline and converges cleanly with the cloud.
            </p>
          </div>
          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {CAPABILITIES.map((cap) => {
              const Icon = cap.icon;
              return (
                <div
                  key={cap.title}
                  className="rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] p-6 shadow-xs transition hover:border-[#4CAF4F]/50"
                >
                  <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#E8F5E9] text-[#4CAF4F]">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-[#263238]">{cap.title}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-[#717171]">{cap.description}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="bg-[#263238] py-8 text-xs text-slate-300">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6">
          <span className="font-semibold text-white">Argus Sentinel 2.0</span>
          <span>Local-First Rust Agent · Firebase Control Plane · Human-Approved Recovery</span>
        </div>
      </footer>
    </div>
  );
}
