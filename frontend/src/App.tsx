import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { TenantProvider } from './contexts/TenantContext';
import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { WorkspaceLayout } from './components/WorkspaceLayout';
import { DeveloperAdminPage } from './pages/DeveloperAdminPage';
import { OverviewPage } from './pages/OverviewPage';
import { ApplicationsPage } from './pages/ApplicationsPage';
import { MonitoringPage } from './pages/MonitoringPage';
import { IncidentsPage } from './pages/IncidentsPage';
import { TeamPage } from './pages/TeamPage';
import { ProfilePage } from './pages/ProfilePage';
import { KernelWatchSimPage } from './pages/simulators/KernelWatchSimPage';
import { WindowsHealthSimPage } from './pages/simulators/WindowsHealthSimPage';
import { InfraPulseSimPage } from './pages/simulators/InfraPulseSimPage';
import { AgentServiceSimPage } from './pages/simulators/AgentServiceSimPage';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F7FA] text-sm text-[#667085]">
        Loading workspace...
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <TenantProvider>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<AuthPage mode="login" />} />
            <Route path="/register" element={<AuthPage mode="register" />} />
            <Route
              path="/app"
              element={
                <ProtectedRoute>
                  <WorkspaceLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<OverviewPage />} />
              <Route path="applications" element={<ApplicationsPage />} />
              <Route path="monitoring" element={<MonitoringPage />} />
              <Route path="command-center" element={<IncidentsPage />} />
              <Route path="recovery" element={<IncidentsPage />} />
              <Route path="incidents" element={<IncidentsPage />} />
              <Route path="team" element={<TeamPage />} />
              <Route path="settings" element={<ProfilePage />} />
              <Route path="profile" element={<ProfilePage />} />
            </Route>
            <Route
              path="/sim/kernelwatch"
              element={
                <ProtectedRoute>
                  <KernelWatchSimPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/sim/windows-health"
              element={
                <ProtectedRoute>
                  <WindowsHealthSimPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/sim/infrapulse"
              element={
                <ProtectedRoute>
                  <InfraPulseSimPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/sim/agent"
              element={
                <ProtectedRoute>
                  <AgentServiceSimPage />
                </ProtectedRoute>
              }
            />
            <Route path="/developer-admin" element={<DeveloperAdminPage />} />
          </Routes>
        </TenantProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
