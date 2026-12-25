import { BrowserRouter, HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { IS_DEMO_MODE } from './lib/mediaUrls';
import { AppShell } from './components/AppShell';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ChatPage } from './pages/ChatPage';
import { DomainsPage } from './pages/DomainsPage';
import { FamilyTreePage } from './pages/FamilyTreePage';
import { FinancePage } from './pages/FinancePage';
import { HealthPage } from './pages/HealthPage';
import { PersonalHealthPage } from './pages/PersonalHealthPage';
import { MapPage } from './pages/MapPage';
import { OverviewPage } from './pages/OverviewPage';
import { PeoplePage } from './pages/PeoplePage';
import { ReaderPage } from './pages/ReaderPage';
import { RulesTriagePage } from './pages/RulesTriagePage';
import { SettingsPage } from './pages/SettingsPage';
import { SourcesPage } from './pages/SourcesPage';
import { TagsPage } from './pages/TagsPage';
import { TimelinePage } from './pages/TimelinePage';
import { UserGuidePage } from './pages/UserGuidePage';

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

export function App() {
  const Router = IS_DEMO_MODE ? HashRouter : BrowserRouter;
  return (
    <QueryClientProvider client={queryClient}>
      <Router>
        <AppShell>
          <ErrorBoundary>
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
              <Route path="/tags" element={<TagsPage />} />
              <Route path="/rules" element={<RulesTriagePage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/guide" element={<UserGuidePage />} />
              <Route path="/user-guide" element={<Navigate to="/guide" replace />} />
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </ErrorBoundary>
        </AppShell>
      </Router>
    </QueryClientProvider>
  );
}
export default App;
