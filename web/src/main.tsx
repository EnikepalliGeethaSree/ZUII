import { lazy, StrictMode, Suspense, useEffect, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Link, NavLink, Navigate, Outlet, RouterProvider, useLocation } from 'react-router';
import { Compass, MessageCircle, Route as RouteIcon, UserRound } from 'lucide-react';
import { registerSW } from 'virtual:pwa-register';
import './app.css';
import { SessionProvider, useSession } from './auth';
import { Button, cx, Logo, RoadLoader } from './ui';
import { Setup, Welcome } from './pages/Welcome';
import { Home } from './pages/Home';
import { loadLang } from './i18n';

const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => { const C = lazy(() => load().then((m) => ({ default: m[name] as ComponentType }))) as ComponentType; return <Suspense fallback={<RoadLoader label="Loading" />}><C /></Suspense>; };
const NAV = [['/', 'Home', MessageCircle], ['/explore', 'Explore', Compass], ['/trips', 'My Trips', RouteIcon], ['/profile', 'Profile', UserRound]] as const;

function Shell() {
  const { user, offline } = useSession(), loc = useLocation();
  useEffect(() => { scrollTo(0, 0); }, [loc.pathname]);
  if (!user) return <Welcome />;
  if (!user.onboarded) return <Setup />;
  return <div className="min-h-dvh lg:pl-24">
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-seam bg-asphalt/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:inset-y-0 lg:right-auto lg:w-24 lg:flex-col lg:items-center lg:gap-2 lg:border-t-0 lg:border-r lg:py-6">
      <NavLink to="/" className="mb-6 hidden lg:block"><Logo className="w-16" /></NavLink>
      {NAV.map(([to, label, Icon]) => <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => cx('flex min-h-16 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium transition-colors lg:w-20 lg:flex-none lg:rounded-xl', isActive || (to === '/' && loc.pathname.startsWith('/chat')) ? 'text-signal lg:bg-panel' : 'text-dust hover:text-chalk')}><Icon className="size-6" />{label}</NavLink>)}
    </nav>
    {offline && <p role="status" className="bg-amber px-4 py-2 text-center text-sm font-medium text-asphalt">You are offline. <Link className="underline" to="/downloads">Downloaded trips</Link>, <Link className="underline" to="/documents">documents</Link> and <Link className="underline" to="/emergency">emergency details</Link> still work.</p>}
    <Outlet />
  </div>;
}
function Full() { const { user } = useSession(); return !user ? <Welcome /> : !user.onboarded ? <Setup /> : <Outlet />; }
const Crash = () => <div className="grid min-h-dvh place-items-center p-6 text-center"><div className="space-y-4"><h1 className="text-4xl">This screen stopped working</h1><p className="text-dust">Your trips are safe. Reload to carry on.</p><Button onClick={() => location.assign('/')}>Reload ZUII</Button></div></div>;

const router = createBrowserRouter([
  { element: <Shell />, errorElement: <Crash />, children: [
    { path: '/', element: <Home /> }, { path: '/chat/:id', element: <Home /> },
    { path: '/explore', element: page(() => import('./pages/Explore'), 'Explore') }, { path: '/explore/:id', element: page(() => import('./pages/Explore'), 'DestinationPage') },
    { path: '/trips', element: page(() => import('./pages/Trips'), 'Trips') }, { path: '/trips/:id', element: page(() => import('./pages/Trip'), 'TripPage') },
    { path: '/profile', element: page(() => import('./pages/Profile'), 'ProfilePage') }, { path: '/emergency', element: page(() => import('./pages/Emergency'), 'Emergency') },
    { path: '/documents', element: page(() => import('./pages/Documents'), 'Documents') }, { path: '/downloads', element: page(() => import('./pages/Downloads'), 'Downloads') }, { path: '/downloads/:id', element: page(() => import('./pages/Downloads'), 'OfflineTrip') },
    { path: '/join/:code', element: page(() => import('./pages/Join'), 'Join') }, { path: '*', element: <Navigate to="/" replace /> },
  ] },
  { path: '/credits', errorElement: <Crash />, element: page(() => import('./pages/Credits'), 'Credits') },
  { path: '/s/:code', errorElement: <Crash />, element: page(() => import('./pages/Shared'), 'Shared') },
  { element: <Full />, errorElement: <Crash />, children: [{ path: '/ride/:id', element: page(() => import('./pages/Ride'), 'Ride') }] },
]);
const Splash = (error?: string) => <div className="grid min-h-dvh place-items-center p-6 text-center"><div className="flex flex-col items-center gap-6"><Logo className="w-40" />{error ? <><p className="text-dust">{error}</p><Button onClick={() => location.reload()}>Try again</Button></> : <svg viewBox="0 0 160 8" className="h-2 w-40"><path d="M0 4h160" stroke="var(--color-signal)" strokeWidth="4" className="roadline" /></svg>}</div></div>;

registerSW({ immediate: true });
void loadLang().then(() => createRoot(document.getElementById('root')!).render(<StrictMode><SessionProvider fallback={Splash}><RouterProvider router={router} /></SessionProvider></StrictMode>));
