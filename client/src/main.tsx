import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import { AppRoutes } from './AppRoutes';
import { ToastProvider } from './components/Toast';

try {
  if (localStorage.getItem('stashu_theme') === 'night')
    document.documentElement.dataset.theme = 'night';
} catch {
  // Private browsing may disable local storage. The default is daylight.
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </ToastProvider>
  </StrictMode>
);
