import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { RespondentApp } from './App';
import '@fontsource-variable/dm-sans';
import './styles.css';
import './components/ui.css';
import { applyTheme, watchSystem } from './theme';
import { Toaster } from './components/ui';

applyTheme();
watchSystem();

// The admin side loads separately so recipients never download it.
const AdminApp = lazy(() => import('./admin/AdminApp'));

function Root() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  if (hash.startsWith('#/admin')) return <Suspense fallback={null}><AdminApp route={hash.slice('#/admin'.length)} /></Suspense>;
  return <RespondentApp />;
}

createRoot(document.getElementById('root')!).render(<StrictMode><Root /><Toaster /></StrictMode>);
