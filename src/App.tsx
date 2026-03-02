import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useEffect, useState, lazy, Suspense } from 'react';
import useAuthStore from './store/authStore';
import Layout from './components/Layout';
import LoginPage from './pages/LoginPage';

// Lazy load pages
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const AssistidaDashboardPage = lazy(() => import('./pages/AssistidaDashboardPage'));
const AssistidaProfilePage = lazy(() => import('./pages/AssistidaProfilePage'));
const MapaPage = lazy(() => import('./pages/MapaPage'));
const AssistitasPage = lazy(() => import('./pages/AssistitasPage'));
const AgressoresPage = lazy(() => import('./pages/AgressoresPage'));
const EquipePage = lazy(() => import('./pages/EquipePage'));
const SOSPage = lazy(() => import('./pages/SOSPage'));
const VisitasPage = lazy(() => import('./pages/VisitasPage'));
const CheckinsPage = lazy(() => import('./pages/CheckinsPage'));
const CidadesPage = lazy(() => import('./pages/CidadesPage'));
const NotificacoesPage = lazy(() => import('./pages/NotificacoesPage'));
const ConfiguracoesPage = lazy(() => import('./pages/ConfiguracoesPage'));
const PlanejamentoPage = lazy(() => import('./pages/PlanejamentoPage'));
const HistoricoPatrulhasPage = lazy(() => import('./pages/HistoricoPatrulhasPage'));

function LoadingFallback() {
  return (
    <div className="loading-page">
      <div className="spinner" style={{ width: 48, height: 48 }} />
      <span className="text-muted">Carregando...</span>
    </div>
  );
}

function ProtectedRoute({ children, roles }: { children: React.ReactNode; roles?: string[] }) {
  const { isAuthenticated, profile } = useAuthStore();

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  if (roles && profile && !roles.includes(profile.tipo)) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Layout>{children}</Layout>;
}

export default function App() {
  const { isAuthenticated, checkSession, profile } = useAuthStore();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    checkSession().finally(() => setLoading(false));
  }, [checkSession]);

  if (loading) {
    return <LoadingFallback />;
  }

  return (
    <BrowserRouter>
      <Suspense fallback={<LoadingFallback />}>
        <Routes>
          {/* Public */}
          <Route
            path="/login"
            element={isAuthenticated ? <Navigate to="/dashboard" replace /> : <LoginPage />}
          />

          {/* Protected Routes */}
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                {profile?.tipo === 'assistida' ? <AssistidaDashboardPage /> : <DashboardPage />}
              </ProtectedRoute>
            }
          />
          <Route
            path="/perfil"
            element={
              <ProtectedRoute roles={['assistida']}>
                <AssistidaProfilePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/mapa"
            element={
              <ProtectedRoute>
                <MapaPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/assistidas"
            element={
              <ProtectedRoute roles={['master', 'admin']}>
                <AssistitasPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/agressores"
            element={
              <ProtectedRoute roles={['master', 'admin']}>
                <AgressoresPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/equipe"
            element={
              <ProtectedRoute roles={['master', 'admin']}>
                <EquipePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/sos"
            element={
              <ProtectedRoute roles={['master', 'admin']}>
                <SOSPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/visitas"
            element={
              <ProtectedRoute roles={['master', 'admin']}>
                <VisitasPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/planejamento"
            element={
              <ProtectedRoute roles={['master', 'admin']}>
                <PlanejamentoPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/checkins"
            element={
              <ProtectedRoute roles={['master', 'admin']}>
                <CheckinsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/historico"
            element={
              <ProtectedRoute roles={['master', 'admin']}>
                <HistoricoPatrulhasPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/notificacoes"
            element={
              <ProtectedRoute roles={['master', 'admin']}>
                <NotificacoesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/cidades"
            element={
              <ProtectedRoute roles={['master']}>
                <CidadesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/configuracoes"
            element={
              <ProtectedRoute roles={['master', 'admin']}>
                <ConfiguracoesPage />
              </ProtectedRoute>
            }
          />

          {/* Catch-all */}
          <Route path="*" element={<Navigate to={isAuthenticated ? '/dashboard' : '/login'} replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
