import { Route, Routes } from 'react-router-dom';
import { HomeRedirect, PortalGate, RequireAuth } from './auth';
import PortalLayout from './components/PortalLayout';
import ChangePassword from './pages/ChangePassword';
import Forbidden from './pages/Forbidden';
import Login from './pages/Login';
import NotFound from './pages/NotFound';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/login" element={<Login />} />
      <Route path="/change-password" element={<RequireAuth><ChangePassword /></RequireAuth>} />
      <Route path="/403" element={<Forbidden />} />
      <Route path="/:portal/*" element={<PortalGate>{(portal) => <PortalLayout portal={portal} />}</PortalGate>} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
