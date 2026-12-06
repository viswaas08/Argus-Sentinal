import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Lock,
  Sparkles,
} from 'lucide-react';
import { ArgusLogo } from '../components/ui/ArgusLogo';

export function LandingPage() {
  return (
    <div className="min-h-screen bg-[#F5F7FA] text-[#182230]">
      {/* Compact Top Navigation */}
      <header className="border-b border-[#E4E7EC] bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <ArgusLogo className="h-8 w-8" />
            <span className="font-display text-base font-bold tracking-tight text-[#182230]">
              Argus Sentinel
            </span>
          </Link>
          <nav className="flex items-center gap-4 sm:gap-6">
            <a
              href="#capabilities"
              className="hidden text-sm font-medium text-[#667085] hover:text-[#182230] sm:inline"
            >
              Capabilities
            </a>
            <a
              href="#architecture"
              className="hidden text-sm font-medium text-[#667085] hover:text-[#182230] sm:inline"
            >
              Architecture
            </a>
            <Link
              to="/login"
              className="text-sm font-medium text-[#344B67] hover:text-[#182230]"
            >
              Sign in
            </Link>
            <Link
              to="/register"
              className="rounded-md bg-[#344B67] px-4 py-2 text-sm font-semibold text-white hover:bg-[#2a3d54]"
            >
              Get Started
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:py-20 space-y-20">
        {/* Asymmetric 7:5 Editorial Hero */}
        <section className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
          <div className="lg:col-span-7 space-y-6">
            <p className="font-mono text-xs font-medium uppercase tracking-widest text-[#54799F]">
              Enterprise Infrastructure Intelligence
            </p>
            <h1 className="font-display text-4xl font-bold leading-tight tracking-tight text-[#182230] sm:text-5xl">
              Detect anomalies early. Prioritize with Adaptation AI. Recover under human control.
            </h1>
            <p className="max-w-2xl text-base leading-relaxed text-[#667085]">
              Argus Sentinel unifies live telemetry monitoring, Adaptation AI incident
              prioritization (P1–P5), and human-gated recovery workflows across connected
              applications and simulated infrastructure consoles.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                to="/register"
                className="inline-flex items-center gap-2 rounded-md bg-[#344B67] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#2a3d54]"
              >
                Create Workspace <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/login"
                className="inline-flex items-center gap-2 rounded-md border border-[#E4E7EC] bg-white px-5 py-2.5 text-sm font-semibold text-[#182230] hover:bg-[#F5F7FA]"
              >
                Sign In to Console
              </Link>
            </div>
          </div>

          {/* Right 5-col Live Operational Architecture Preview */}
          <div className="lg:col-span-5">
            <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-[#E4E7EC] pb-3">
                <div>
                  <p className="font-mono text-[11px] uppercase tracking-wider text-[#667085]">
                    Operational Pipeline
                  </p>
                  <h2 className="font-display text-sm font-semibold text-[#182230]">
                    End-to-End Incident Lifecycle
                  </h2>
                </div>
                <span className="rounded-md border border-[#27845A]/30 bg-[#27845A]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#27845A]">
                  Zero-Trust Gate
                </span>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2.5">
                  <span className="flex items-center gap-2 font-medium text-[#182230]">
                    <Activity className="h-4 w-4 text-[#54799F]" />
                    1. Telemetry Ingestion
                  </span>
                  <span className="font-mono text-[11px] text-[#667085]">API Key / Agent</span>
                </div>
                <div className="flex items-center justify-between rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2.5">
                  <span className="flex items-center gap-2 font-medium text-[#182230]">
                    <Sparkles className="h-4 w-4 text-[#344B67]" />
                    2. Adaptation AI Prioritization
                  </span>
                  <span className="font-mono text-[11px] text-[#344B67]">P1–P5 Scoring</span>
                </div>
                <div className="flex items-center justify-between rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2.5">
                  <span className="flex items-center gap-2 font-medium text-[#182230]">
                    <Lock className="h-4 w-4 text-[#B7791F]" />
                    3. Human Approval Gate
                  </span>
                  <span className="font-mono text-[11px] text-[#B7791F]">Allowlisted Actions</span>
                </div>
                <div className="flex items-center justify-between rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3 py-2.5">
                  <span className="flex items-center gap-2 font-medium text-[#182230]">
                    <CheckCircle2 className="h-4 w-4 text-[#27845A]" />
                    4. Independent Verification
                  </span>
                  <span className="font-mono text-[11px] text-[#27845A]">Audited</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Asymmetric 8:4 Section: Capabilities */}
        <section id="capabilities" className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-lg border border-[#E4E7EC] bg-white p-6 lg:col-span-8 space-y-4">
            <p className="font-mono text-[11px] uppercase tracking-wider text-[#54799F]">
              Monitoring & Intelligence
            </p>
            <h2 className="font-display text-2xl font-bold text-[#182230]">
              Built for deterministic visibility and transparent AI triage
            </h2>
            <p className="text-sm leading-relaxed text-[#667085]">
              Connect applications via designated API keys or register simulated devices through
              single-use Agent Service keys. Telemetry anomalies are evaluated using robust
              statistical thresholds and prioritized by Adaptation AI with explicit severity,
              business impact, and urgency factors.
            </p>
            <div className="grid gap-4 pt-2 sm:grid-cols-2">
              <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-4">
                <h3 className="font-display text-sm font-semibold text-[#182230]">
                  Adaptation AI Prioritization
                </h3>
                <p className="mt-1 text-xs text-[#667085]">
                  Every recorded incident receives a P1–P5 band, numeric score, and natural-language
                  rationale via your configured Cloudflare or Render AI proxy.
                </p>
              </div>
              <div className="rounded-md border border-[#E4E7EC] bg-[#F5F7FA] p-4">
                <h3 className="font-display text-sm font-semibold text-[#182230]">
                  Simulated Application Consoles
                </h3>
                <p className="mt-1 text-xs text-[#667085]">
                  Test KernelWatch Linux, Windows Health, InfraPulse Fleet, and Agent Service
                  devices safely without touching physical host operating systems.
                </p>
              </div>
            </div>
          </div>

          <div
            id="architecture"
            className="rounded-lg border border-[#E4E7EC] bg-white p-6 lg:col-span-4 flex flex-col justify-between space-y-4"
          >
            <div className="space-y-3">
              <Cpu className="h-5 w-5 text-[#344B67]" />
              <h2 className="font-display text-lg font-bold text-[#182230]">
                Safety-First Recovery
              </h2>
              <p className="text-xs leading-relaxed text-[#667085]">
                AI recommendations never execute autonomously. Operators review action previews,
                approve allowlisted remediations, and verify post-action health states with full
                Firestore audit trails.
              </p>
            </div>
            <Link
              to="/login"
              className="inline-flex items-center justify-between rounded-md border border-[#E4E7EC] bg-[#F5F7FA] px-3.5 py-2.5 text-xs font-semibold text-[#344B67] hover:bg-[#E4E7EC]/60"
            >
              <span>Open Operations Console</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E4E7EC] bg-white py-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 text-xs text-[#667085] sm:px-6">
          <span>Argus Sentinel — Multi-Tenant Infrastructure Operations</span>
          <div className="flex items-center gap-4">
            <Link to="/login" className="hover:text-[#182230]">
              Sign in
            </Link>
            <Link to="/register" className="hover:text-[#182230]">
              Register
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
