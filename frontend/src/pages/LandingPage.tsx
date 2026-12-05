import { Link } from 'react-router-dom';
import { Shield, Activity, Cpu, Lock, ArrowRight } from 'lucide-react';

export function LandingPage() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Shield className="h-7 w-7 text-cyan-400" />
            <span className="text-lg font-bold tracking-tight">Argus Sentinel</span>
          </div>
          <div className="flex items-center gap-4">
            <Link to="/login" className="text-sm text-slate-300 hover:text-white">
              Sign in
            </Link>
            <Link
              to="/register"
              className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-medium text-slate-950 hover:bg-cyan-400"
            >
              Get Started
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-20">
        <div className="max-w-3xl">
          <p className="mb-3 text-sm font-semibold uppercase tracking-wider text-cyan-400">
            Multi-Tenant AI Infrastructure Operations
          </p>
          <h1 className="text-4xl font-extrabold tracking-tight sm:text-5xl">
            Predict failures. Detect anomalies. Recover safely with human approval.
          </h1>
          <p className="mt-6 text-lg text-slate-400">
            Argus Sentinel monitors Windows and Linux hosts with a single lightweight Host Agent,
            analyzes telemetry with four coordinated AI workers, and enforces deterministic policy
            and human approval before any remediation executes.
          </p>
          <div className="mt-8 flex flex-wrap gap-4">
            <Link
              to="/register"
              className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-cyan-400"
            >
              Create Workspace <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/login"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-5 py-3 text-sm font-semibold text-slate-200 hover:bg-slate-900"
            >
              Sign In to Console
            </Link>
          </div>
        </div>

        <div className="mt-20 grid gap-6 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
            <Activity className="h-6 w-6 text-cyan-400" />
            <h2 className="mt-4 text-lg font-semibold">Cross-Platform Host Agent</h2>
            <p className="mt-2 text-sm text-slate-400">
              Single Python agent for Windows 10/11/Server and Ubuntu/Debian Linux with SQLite
              offline buffering and least-privilege service execution.
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
            <Cpu className="h-6 w-6 text-emerald-400" />
            <h2 className="mt-4 text-lg font-semibold">4 Coordinated AI Workers</h2>
            <p className="mt-2 text-sm text-slate-400">
              Prediction, Detection, Recovery, and Verification workers supervised by the Python
              Argus Orchestrator with deterministic priority scoring.
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6">
            <Lock className="h-6 w-6 text-amber-400" />
            <h2 className="mt-4 text-lg font-semibold">Zero-Trust Recovery Gate</h2>
            <p className="mt-2 text-sm text-slate-400">
              No arbitrary AI shell execution. Every remediation requires allowlist validation,
              human approval, and independent post-action verification.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
