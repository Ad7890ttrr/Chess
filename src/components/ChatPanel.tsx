import React, { useEffect, useRef, useState } from 'react';
import { Send } from 'lucide-react';
import type { ChatMessage } from '../shared/types.ts';
import { formatTemplate, type TranslationDict } from '../i18n/translations.ts';

interface Props {
  messages: ChatMessage[];
  mySessionId: string;
  t: TranslationDict;
  onSend: (text: string) => void;
}

function getSystemText(msg: ChatMessage, t: TranslationDict): string {
  switch (msg.systemKey) {
    case 'joined':
      return formatTemplate(t.sysJoined, msg.systemParams);
    case 'left':
      return formatTemplate(t.sysLeft, msg.systemParams);
    case 'gameStarted':
      return t.sysGameStarted;
    case 'rematchRequested':
      return formatTemplate(t.sysRematchRequested, msg.systemParams);
    case 'rematchStarted':
      return t.sysRematchStarted;
    case 'drawOffered':
      return formatTemplate(t.sysDrawOffered, msg.systemParams);
    case 'drawDeclined':
      return formatTemplate(t.sysDrawDeclined, msg.systemParams);
    case 'gameResigned':
      return formatTemplate(t.sysGameResigned, msg.systemParams);
    case 'disconnected':
      return formatTemplate(t.sysDisconnected, msg.systemParams);
    case 'reconnected':
      return formatTemplate(t.sysReconnected, msg.systemParams);
    default:
      return msg.text;
  }
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

export const ChatPanel: React.FC<Props> = ({ messages, mySessionId, t, onSend }) => {
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSend(trimmed);
    setDraft('');
  };

  return (
    <div className="flex h-full min-h-[220px] flex-col border-2 border-surface-border bg-p8-navy">
      <div className="flex items-center justify-between border-b-2 border-surface-border px-3 py-2">
        <span className="font-display text-sm font-bold text-p8-white">{t.chatTitle}</span>
        <span className="text-[11px] text-p8-silver tabular-nums">{messages.length}</span>
      </div>

      <div
        ref={listRef}
        className="flex-1 space-y-2 overflow-y-auto p-3 text-xs"
        style={{ maxHeight: '280px' }}
      >
        {messages.length === 0 ? (
          <div className="py-6 text-center text-p8-silver">{t.chatEmpty}</div>
        ) : (
          messages.map((msg) => {
            if (msg.senderRole === 'system') {
              return (
                <div key={msg.id} className="flex items-baseline gap-2 text-p8-yellow">
                  <span className="shrink-0 text-[10px] text-p8-indigo tabular-nums">
                    {formatTime(msg.timestamp)}
                  </span>
                  <span className="break-words">{getSystemText(msg, t)}</span>
                </div>
              );
            }
            const isMine = msg.senderId === mySessionId;
            const roleColor = msg.senderRole === 'w' ? 'text-p8-peach' : 'text-p8-blue';
            return (
              <div key={msg.id} className="break-words">
                <div className="flex items-baseline gap-1.5">
                  <span className={`font-bold ${roleColor}`}>{msg.senderName}</span>
                  <span className="text-[10px] text-p8-indigo tabular-nums">
                    {isMine ? '· ' : ''}
                    {formatTime(msg.timestamp)}
                  </span>
                </div>
                <p className="mt-0.5 whitespace-pre-wrap text-p8-white">{msg.text}</p>
              </div>
            );
          })
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex border-t-2 border-surface-border">
        <input
          type="text"
          value={draft}
          maxLength={240}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={t.chatPlaceholder}
          className="min-w-0 flex-1 bg-surface-canvas px-3 py-2 text-xs text-p8-white placeholder:text-p8-indigo focus:outline-none"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          aria-label={t.send}
          className="flex shrink-0 cursor-pointer items-center justify-center gap-1.5 border-l-2 border-surface-border bg-p8-blue px-3 py-2 text-xs font-bold text-p8-black hover:bg-p8-yellow disabled:cursor-not-allowed disabled:bg-p8-slate disabled:text-p8-silver"
        >
          <Send className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{t.send}</span>
        </button>
      </form>
    </div>
  );
};
