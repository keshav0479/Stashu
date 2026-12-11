import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import {
  DashboardPage,
  RestorePage,
  SellPage,
  SettingsPage,
  StorefrontPage,
  UnlockPage,
} from './components';
import NotFoundPage from './components/NotFoundPage';

// The home page (3D island, game) loads on its own, so buyer and seller pages stay light.
const HomeV2 = lazy(() => import('./home-v2/HomeV2'));

function RouteTransition({ children }: { children: ReactNode }) {
  const location = useLocation();

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [location.pathname]);

  return (
    <div key={location.pathname} className="route-appear">
      {children}
    </div>
  );
}

export function AppRoutes() {
  return (
    <RouteTransition>
      <Routes>
        <Route
          path="/"
          element={
            <Suspense fallback={<div className="home-loading" />}>
              <HomeV2 />
            </Suspense>
          }
        />
        <Route path="/sell" element={<SellPage />} />
        <Route path="/s/:id" element={<UnlockPage />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/restore" element={<RestorePage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/p/:npub" element={<StorefrontPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </RouteTransition>
  );
}
