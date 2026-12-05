import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { TenantProvider } from './contexts/TenantContext';
import { LandingPage } from './pages/LandingPage';
import { AuthPage } from './pages/AuthPage';
import { WorkspaceLayout } from './components/WorkspaceLayout';
import { DeveloperAdminPage } from './pages/DeveloperAdminPage';
import { AgentsPage } from './pages/AgentsPage';
import { OverviewPage } from './pages/OverviewPage';
import { MonitoringPage } from './pages/MonitoringPage';
import { AiOperationsPage } from './pages/AiOperationsPage';
import { IncidentsPage } from './pages/IncidentsPage';
import { RecoveryCenterPage } from './pages/RecoveryCenterPage';
import { TeamPage } from './pages/TeamPage';
import { FinOpsPage } from './pages/FinOpsPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
import { ProfilePage } from './pages/ProfilePage';
import { AiAssistantPage } from './pages/AiAssistantPage';
import { AiSettingsPage } from './pages/AiSettingsPage';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-400">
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
              <Route path="monitoring" element={<MonitoringPage />} />
              <Route path="ai-ops" element={<AiOperationsPage />} />
              <Route path="assistant" element={<AiAssistantPage />} />
              <Route path="ai-settings" element={<AiSettingsPage />} />
              <Route path="incidents" element={<IncidentsPage />} />
              <Route path="agents" element={<AgentsPage />} />
              <Route path="integrations" element={<IntegrationsPage />} />
              <Route path="recovery" element={<RecoveryCenterPage />} />
              <Route path="finops" element={<FinOpsPage />} />
              <Route path="team" element={<TeamPage />} />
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
