import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './lib/auth-context.js';
import { ChatPage } from './pages/ChatPage.js';
import { LivePage } from './pages/LivePage.js';
import { LoginPage } from './pages/LoginPage.js';
import { PredictPage } from './pages/PredictPage.js';
import { ScorecardPage } from './pages/ScorecardPage.js';
import { ComingSoonPage } from './pages/ComingSoonPage.js';

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<LivePage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/card" element={<ScorecardPage />} />
          <Route path="/predict" element={<PredictPage />} />
          <Route path="/chat" element={<ChatPage />} />
          <Route path="/ask" element={<ComingSoonPage title="Ask the match" />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
