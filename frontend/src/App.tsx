import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { TenantProvider } from './contexts/TenantContext';
import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { WorkspaceLayout } from './components/WorkspaceLayout';
import { DeveloperAdminPage } from './pages/DeveloperAdminPage';
import { OverviewPage } from './pages/OverviewPage';
import { FleetPage } from './pages/fleet/FleetPage';
import { MachineDetailPage } from './pages/fleet/MachineDetailPage';
import { ApplicationsPage } from './pages/ApplicationsPage';
import { MonitoringPage } from './pages/MonitoringPage';
import { IncidentsPage } from './pages/IncidentsPage';
import { DiagnosticsPage } from './pages/DiagnosticsPage';
import { TeamPage } from './pages/TeamPage';
import { ProfilePage } from './pages/ProfilePage';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F7FA] text-sm text-[#717171]">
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
              <Route path="fleet" element={<FleetPage />} />
              <Route path="fleet/:machineId" element={<MachineDetailPage />} />
              <Route path="applications" element={<ApplicationsPage />} />
              <Route path="monitoring" element={<MonitoringPage />} />
              <Route path="command-center" element={<IncidentsPage />} />
              <Route path="recovery" element={<IncidentsPage />} />
              <Route path="incidents" element={<IncidentsPage />} />
              <Route path="diagnostics" element={<DiagnosticsPage />} />
              <Route path="team" element={<TeamPage />} />
              <Route path="settings" element={<ProfilePage />} />
              <Route path="profile" element={<ProfilePage />} />
            </Route>
            <Route path="/developer-admin" element={<DeveloperAdminPage />} />
          </Routes>
        </TenantProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
