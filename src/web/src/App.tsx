import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './lib/auth-context.js';
import { AdminPage } from './pages/AdminPage.js';
import { AskPage } from './pages/AskPage.js';
import { ChatPage } from './pages/ChatPage.js';
import { LivePage } from './pages/LivePage.js';
import { LoginPage } from './pages/LoginPage.js';
import { MatchesPage } from './pages/MatchesPage.js';
import { PredictPage } from './pages/PredictPage.js';
import { ScorecardPage } from './pages/ScorecardPage.js';
import { SummaryPage } from './pages/SummaryPage.js';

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
          <Route path="/summary" element={<SummaryPage />} />
          <Route path="/matches" element={<MatchesPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/ask" element={<AskPage />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
