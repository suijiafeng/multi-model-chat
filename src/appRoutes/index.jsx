import { Suspense, lazy } from 'react';
import { BrowserRouter as Router, Route, Routes, Navigate } from 'react-router-dom';
import LoadingSpinner from '../components/LoadingSpinner';

const ChatInterface = lazy(() => import('../components/ChatInterface'));

const Layout = () => {
  return (
    <Router>
      <Suspense fallback={<LoadingSpinner />}>
        <Routes>
          <Route path="/" element={<Navigate to="/new" replace />} />
          <Route path="/new" element={<ChatInterface />} />
          <Route path="/c/:chatId" element={<ChatInterface />} />
          <Route path="*" element={<Navigate to="/new" replace />} />
        </Routes>
      </Suspense>
    </Router>
  );
};

export default Layout;
