import { lazy, Suspense, useEffect, useState } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import Home from './home/Home';
import NotFoundPage from './components/NotFoundPage';

const SellPage = lazy(() => import('./components/SellPage').then((m) => ({ default: m.SellPage })));
const UnlockPage = lazy(() =>
  import('./components/UnlockPage').then((m) => ({ default: m.UnlockPage }))
);
const RestorePage = lazy(() =>
  import('./components/RestorePage').then((m) => ({ default: m.RestorePage }))
);
const SettingsPage = lazy(() =>
  import('./components/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const StorefrontPage = lazy(() =>
  import('./components/StorefrontPage').then((m) => ({ default: m.StorefrontPage }))
);
const DashboardPage = lazy(() =>
  import('./components/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);

export function AppRoutes() {
  const { pathname } = useLocation();
  // Keep the file out of the URL, storage and browser history. SellPage takes
  // ownership when it mounts, including when recovery setup comes first.
  const [droppedFile, setDroppedFile] = useState<File | null>(null);

  useEffect(() => {
    const target = document.getElementById(window.location.hash.slice(1));
    if (target) target.scrollIntoView({ behavior: 'instant' });
    else window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname]);

  return (
    <div key={pathname} className="route-appear">
      <Suspense
        fallback={
          <div className="route-loading" role="status">
            Loading…
          </div>
        }
      >
        <Routes>
          <Route path="/" element={<Home onDropFile={setDroppedFile} />} />
          <Route
            path="/sell"
            element={<SellPage droppedFile={droppedFile} onHandoff={setDroppedFile} />}
          />
          <Route path="/s/:id" element={<UnlockPage />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/restore" element={<RestorePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/p/:npub" element={<StorefrontPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </div>
  );
}
