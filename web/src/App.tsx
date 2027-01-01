import { Suspense, lazy } from 'react';
import { BrowserRouter, HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { IS_DEMO_MODE } from './lib/mediaUrls';
import { AppShell } from './components/AppShell';
import { ErrorBoundary } from './components/ErrorBoundary';

const CareerPage = lazy(() => import('./pages/CareerPage').then((m) => ({ default: m.CareerPage })));
const ChatPage = lazy(() => import('./pages/ChatPage').then((m) => ({ default: m.ChatPage })));
const DomainsPage = lazy(() => import('./pages/DomainsPage').then((m) => ({ default: m.DomainsPage })));
const FamilyTreePage = lazy(() => import('./pages/FamilyTreePage').then((m) => ({ default: m.FamilyTreePage })));
const FinancePage = lazy(() => import('./pages/FinancePage').then((m) => ({ default: m.FinancePage })));
const HealthPage = lazy(() => import('./pages/HealthPage').then((m) => ({ default: m.HealthPage })));
const PersonalHealthPage = lazy(() =>
  import('./pages/PersonalHealthPage').then((m) => ({ default: m.PersonalHealthPage })),
);
const MapPage = lazy(() => import('./pages/MapPage').then((m) => ({ default: m.MapPage })));
const OverviewPage = lazy(() => import('./pages/OverviewPage').then((m) => ({ default: m.OverviewPage })));
const PeoplePage = lazy(() => import('./pages/PeoplePage').then((m) => ({ default: m.PeoplePage })));
const ReaderPage = lazy(() => import('./pages/ReaderPage').then((m) => ({ default: m.ReaderPage })));
const RulesTriagePage = lazy(() => import('./pages/RulesTriagePage').then((m) => ({ default: m.RulesTriagePage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const SourcesPage = lazy(() => import('./pages/SourcesPage').then((m) => ({ default: m.SourcesPage })));
const TagsPage = lazy(() => import('./pages/TagsPage').then((m) => ({ default: m.TagsPage })));
const TimelinePage = lazy(() => import('./pages/TimelinePage').then((m) => ({ default: m.TimelinePage })));
const UserGuidePage = lazy(() => import('./pages/UserGuidePage').then((m) => ({ default: m.UserGuidePage })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5000,
      retry: 1,
    },
  },
});

function RedirectToReader() {
  const { search } = useLocation();
  return <Navigate to={`/reader${search}`} replace />;
}

function RouteFallback() {
  return (
    <div className="flex min-h-[40vh] items-center justify-center text-sm text-stone-500">
      Loading view…
    </div>
  );
}

export function App() {
  const Router = IS_DEMO_MODE ? HashRouter : BrowserRouter;
  return (
    <QueryClientProvider client={queryClient}>
      <Router>
        <AppShell>
          <ErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/" element={<Navigate to="/dashboard" replace />} />
                <Route path="/dashboard" element={<OverviewPage />} />
                <Route path="/overview" element={<Navigate to="/dashboard" replace />} />
                <Route path="/timeline" element={<TimelinePage />} />
                <Route path="/map" element={<MapPage />} />
                <Route path="/domains" element={<DomainsPage />} />
                <Route path="/health" element={<PersonalHealthPage />} />
                <Route path="/audit" element={<HealthPage />} />
                <Route path="/reader" element={<ReaderPage />} />
                <Route path="/explorer" element={<RedirectToReader />} />
                <Route path="/reader-new" element={<RedirectToReader />} />
                <Route path="/chat" element={<ChatPage />} />
                <Route path="/sources" element={<SourcesPage />} />
                <Route path="/people" element={<PeoplePage />} />
                <Route path="/family" element={<FamilyTreePage />} />
                <Route path="/family-tree" element={<FamilyTreePage />} />
                <Route path="/finance" element={<FinancePage />} />
                <Route path="/career" element={<CareerPage />} />
                <Route path="/tags" element={<TagsPage />} />
                <Route path="/rules" element={<RulesTriagePage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/guide" element={<UserGuidePage />} />
                <Route path="/user-guide" element={<Navigate to="/guide" replace />} />
                <Route path="*" element={<Navigate to="/dashboard" replace />} />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </AppShell>
      </Router>
    </QueryClientProvider>
  );
}
export default App;
