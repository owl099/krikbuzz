import { ChatPanel } from '../components/ChatPanel.js';
import { MatchPage } from '../components/MatchPage.js';
import { useChatMessages } from '../lib/useChat.js';
import { useLiveMatch } from '../lib/useLiveMatch.js';

const MATCH_ID = 'demo';

export function ChatPage() {
  const chat = useChatMessages(MATCH_ID);
  const live = useLiveMatch(MATCH_ID, chat.apply);
  return (
    <MatchPage title="Fan chat" live={live}>
      <main className="flex min-h-0 flex-1 flex-col">
        <ChatPanel matchId={MATCH_ID} live={live} chat={chat} />
      </main>
    </MatchPage>
  );
}
