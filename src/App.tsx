import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useEffect, useState, lazy, Suspense } from 'react';
import useAuthStore from './store/authStore';
import Layout from './components/Layout';
import ErrorBoundary from './components/ErrorBoundary';
import LoginPage from './pages/LoginPage';
import { registerPushForUser, triggerPushDispatch, registerPushCatchup } from './services/pushNotificationService';
import { supabase } from './lib/supabase';

function PageLoading() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60vh' }}>
      <div className="spinner" style={{ width: 36, height: 36 }} />
    </div>
  );
}

// Lazy load pages
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const AssistidaDashboardPage = lazy(() => import('./pages/AssistidaDashboardPage'));
const AssistidaProfilePage = lazy(() => import('./pages/AssistidaProfilePage'));
const MapaPage = lazy(() => import('./pages/MapaPage'));
const AssistitasPage = lazy(() => import('./pages/AssistitasPage'));
const PostosFixosPage = lazy(() => import('./pages/PostosFixosPage'));
const AgressoresPage = lazy(() => import('./pages/AgressoresPage'));
const EquipePage = lazy(() => import('./pages/EquipePage'));
const SOSPage = lazy(() => import('./pages/SOSPage'));
const VisitasPage = lazy(() => import('./pages/VisitasPage'));
const AssistidaVisitasPage = lazy(() => import('./pages/AssistidaVisitasPage'));
const VisitasHistoricoPage = lazy(() => import('./pages/VisitasHistoricoPage'));
const CidadesPage = lazy(() => import('./pages/CidadesPage'));
const NotificacoesPage = lazy(() => import('./pages/NotificacoesPage'));
const ConfiguracoesPage = lazy(() => import('./pages/ConfiguracoesPage'));
const PlanejamentoPage = lazy(() => import('./pages/PlanejamentoPage'));
const HistoricoPatrulhasPage = lazy(() => import('./pages/HistoricoPatrulhasPage'));
const MinhasNotificacoesPage = lazy(() => import('./pages/MinhasNotificacoesPage'));
const AuditoriaPage = lazy(() => import('./pages/AuditoriaPage'));
const RelatoriosPage = lazy(() => import('./pages/RelatoriosPage'));
const MeuPerfilPage = lazy(() => import('./pages/MeuPerfilPage'));
const PostoFixoSosPage = lazy(() => import('./pages/PostoFixoSosPage'));
const HistoricoPostosPage = lazy(() => import('./pages/HistoricoPostosPage'));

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

  // Posto fixo can only access /posto-fixo/* and /meu-perfil
  if (profile?.tipo === 'posto_fixo' && roles && !roles.includes('posto_fixo')) {
    return <Navigate to="/posto-fixo/sos" replace />;
  }

  if (roles && profile && !roles.includes(profile.tipo)) {
    return <Navigate to="/dashboard" replace />;
  }

  return (
    <Layout>
      <Suspense fallback={<PageLoading />}>
        {children}
      </Suspense>
    </Layout>
  );
}

export default function App() {
  const { isAuthenticated, checkSession, profile } = useAuthStore();
  const [loading, setLoading] = useState(true);
  const defaultAuthenticatedRoute = profile?.tipo === 'assistida' ? '/dashboard' : profile?.tipo === 'posto_fixo' ? '/posto-fixo/sos' : '/mapa';

  useEffect(() => {
    let cancelled = false;
    const hardTimeout = setTimeout(() => {
      if (!cancelled) {
        setLoading(false);
      }
    }, 7000);
    checkSession()
      .catch(() => { })
      .finally(() => {
        if (!cancelled) {
          clearTimeout(hardTimeout);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
      clearTimeout(hardTimeout);
    };
  }, [checkSession]);

  useEffect(() => {
    if (!isAuthenticated || !profile) return;
    const canRunDispatch =
      profile.tipo === 'master' ||
      profile.tipo === 'coordenador' ||
      profile.tipo === 'admin';

    registerPushForUser(profile).then(() => {
      if (canRunDispatch) {
        triggerPushDispatch();
      }
      registerPushCatchup(); // Catch-up ao voltar foco / reconectar (Android)
    });

    const interval = setInterval(async () => {
      if (!canRunDispatch) return;
      const { data: { user } } = await supabase.auth.getUser();
      if (user && useAuthStore.getState().isAuthenticated) {
        triggerPushDispatch();
      }
    }, 60_000);

    return () => clearInterval(interval);
  }, [isAuthenticated, profile]);

  if (loading) {
    return <LoadingFallback />;
  }

  return (
    <ErrorBoundary>
    <BrowserRouter>
      <Routes>
        {/* Public */}
        <Route
          path="/login"
          element={isAuthenticated ? <Navigate to={defaultAuthenticatedRoute} replace /> : <LoginPage />}
        />
        <Route path="/" element={<Navigate to={isAuthenticated ? defaultAuthenticatedRoute : '/login'} replace />} />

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
            <ProtectedRoute roles={['master', 'coordenador', 'admin', 'operador']}>
              <MapaPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/assistidas"
          element={
            <ProtectedRoute roles={['master', 'coordenador']}>
              <AssistitasPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/postos-fixos"
          element={
            <ProtectedRoute roles={['master', 'coordenador']}>
              <PostosFixosPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/agressores"
          element={
            <ProtectedRoute roles={['master', 'coordenador']}>
              <AgressoresPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/equipe"
          element={
            <ProtectedRoute roles={['master', 'coordenador']}>
              <EquipePage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/sos"
          element={
            <ProtectedRoute roles={['master', 'coordenador', 'admin', 'operador']}>
              <SOSPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/visitas"
          element={
            <ProtectedRoute roles={['master', 'coordenador', 'admin', 'operador']}>
              <VisitasPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/minhas-visitas"
          element={
            <ProtectedRoute roles={['assistida']}>
              <AssistidaVisitasPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/historico-visitas"
          element={
            <ProtectedRoute roles={['master', 'coordenador', 'admin', 'operador']}>
              <VisitasHistoricoPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/planejamento"
          element={
            <ProtectedRoute roles={['master', 'coordenador', 'admin', 'operador']}>
              <PlanejamentoPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/historico"
          element={
            <ProtectedRoute roles={['master', 'coordenador', 'admin', 'operador']}>
              <HistoricoPatrulhasPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/historico-postos"
          element={
            <ProtectedRoute roles={['master', 'coordenador']}>
              <HistoricoPostosPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/notificacoes"
          element={
            <ProtectedRoute roles={['master', 'coordenador']}>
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
            <ProtectedRoute roles={['master', 'coordenador']}>
              <ConfiguracoesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/minhas-notificacoes"
          element={
            <ProtectedRoute roles={['assistida', 'master', 'coordenador']}>
              <MinhasNotificacoesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/auditoria"
          element={
            <ProtectedRoute roles={['master', 'coordenador']}>
              <AuditoriaPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/relatorios"
          element={
            <ProtectedRoute roles={['master', 'coordenador']}>
              <RelatoriosPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/meu-perfil"
          element={
            <ProtectedRoute roles={['master', 'coordenador', 'admin', 'operador', 'posto_fixo']}>
              <MeuPerfilPage />
            </ProtectedRoute>
          }
        />

        {/* Posto Fixo Routes */}
        <Route
          path="/posto-fixo/sos"
          element={
            <ProtectedRoute roles={['posto_fixo']}>
              <PostoFixoSosPage />
            </ProtectedRoute>
          }
        />

        {/* Catch-all */}
        <Route path="*" element={<Navigate to={isAuthenticated ? defaultAuthenticatedRoute : '/login'} replace />} />
      </Routes>
    </BrowserRouter>
    </ErrorBoundary>
  );
}
