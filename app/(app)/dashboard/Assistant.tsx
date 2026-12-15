'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowUp, RotateCcw, Sparkles } from 'lucide-react';
import { ASSISTANT_FAILED, MAX_HISTORY, MAX_QUESTION_LENGTH, SUGGESTED_QUESTIONS, replyParts, type ChatTurn, type ReplyLinks } from '../../../lib/assistant';

// "Ask Civic Radar" (team add-on, YA): the dashboard's chat assistant. It
// sends the conversation to POST /api/assistant, which answers about the
// resident's meetings, officials and votes, how to use Civic Radar, and how
// local government works. Meetings, officials and app pages in replies link to
// their pages. The conversation is kept only in this page.

type Message = ChatTurn & { links?: ReplyLinks; error?: boolean };

const NO_LINKS: ReplyLinks = { meetings: {}, officials: {} };

export function ReplyText({ text, links }: { text: string; links: ReplyLinks }) {
  return (
    <>
      {replyParts(text, links).map((part, i) =>
        part.kind === 'text' ? (
          <span key={i}>{part.text}</span>
        ) : (
          <Link
            key={i}
            href={part.href}
            className="mx-0.5 inline-flex items-center rounded-md bg-accent-wash px-1.5 text-[13px] font-semibold text-accent-strong hover:underline"
            title={part.title}
          >
            {part.label}
          </Link>
        ),
      )}
    </>
  );
}

export default function Assistant() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy]);

  async function ask(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    const history = messages.filter((m) => !m.error).map(({ role, content }) => ({ role, content }));
    const turns: ChatTurn[] = [...history.slice(-MAX_HISTORY), { role: 'user', content: q }];
    // The history must start with the resident.
    while (turns.length > 1 && turns[0].role !== 'user') turns.shift();
    setMessages((m) => [...m, { role: 'user', content: q }]);
    setQuestion('');
    setBusy(true);
    try {
      const res = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('access_token') ?? ''}` },
        body: JSON.stringify({ messages: turns }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && typeof data?.reply === 'string') {
        setMessages((m) => [...m, { role: 'assistant', content: data.reply, links: { meetings: data.links?.meetings ?? {}, officials: data.links?.officials ?? {} } }]);
      } else {
        const message = typeof data?.error === 'string' && res.status !== 500 && res.status !== 502 && res.status !== 503 ? data.error : ASSISTANT_FAILED;
        setMessages((m) => [...m, { role: 'assistant', content: message, error: true }]);
      }
    } catch {
      setMessages((m) => [...m, { role: 'assistant', content: ASSISTANT_FAILED, error: true }]);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  return (
    <section aria-labelledby="assistant-heading" data-tour="assistant" className="flex flex-col rounded-xl border border-line bg-card">
      <div className="flex items-center gap-3 border-b border-line px-4 py-3">
        <span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-full bg-accent-wash text-accent-strong">
          <Sparkles className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="assistant-heading" className="text-base font-semibold leading-tight">Ask Civic Radar</h2>
          <p className="text-xs text-fg-muted">Your meetings, officials, and how things work</p>
        </div>
        {messages.length > 0 ? (
          <button
            type="button"
            onClick={() => setMessages([])}
            aria-label="Start a new conversation"
            title="New conversation"
            className="grid h-8 w-8 place-items-center rounded-full text-fg-muted hover:bg-raised hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div ref={listRef} role="log" aria-live="polite" aria-label="Conversation" className="max-h-[420px] min-h-[180px] flex-1 overflow-y-auto px-4 py-3">
        {messages.length === 0 ? (
          <div>
            <p className="text-sm text-fg-muted">Ask about your meetings and officials, how local government works, or how to use Civic Radar. Try:</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {SUGGESTED_QUESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => ask(s)}
                  className="rounded-full border border-line bg-surface px-3 py-1.5 text-left text-xs font-medium text-fg hover:border-accent hover:text-accent-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {messages.map((m, i) => (
              <li key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                <div
                  className={`max-w-[88%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${
                    m.role === 'user'
                      ? 'rounded-br-md bg-accent-strong text-on-dark'
                      : m.error
                        ? 'rounded-bl-md bg-danger-wash text-danger-soft'
                        : 'rounded-bl-md bg-raised text-fg'
                  }`}
                >
                  <span className="sr-only">{m.role === 'user' ? 'You: ' : 'Civic Radar: '}</span>
                  {m.role === 'assistant' && !m.error ? <ReplyText text={m.content} links={m.links ?? NO_LINKS} /> : m.content}
                </div>
              </li>
            ))}
            {busy ? (
              <li className="flex justify-start">
                <span className="rounded-2xl rounded-bl-md bg-raised px-3.5 py-2 text-sm text-fg-muted">Looking that up…</span>
              </li>
            ) : null}
          </ul>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
        className="flex items-end gap-2 border-t border-line p-3"
      >
        <label htmlFor="assistant-input" className="sr-only">Ask Civic Radar a question</label>
        <textarea
          id="assistant-input"
          ref={inputRef}
          value={question}
          maxLength={MAX_QUESTION_LENGTH}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              ask(question);
            }
          }}
          rows={1}
          placeholder="Who chairs the Planning Board?"
          className="max-h-32 min-h-10 flex-1 resize-none rounded-lg border border-line bg-surface px-3 py-2 text-sm text-fg placeholder:text-fg-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30"
        />
        <button
          type="submit"
          disabled={busy || !question.trim()}
          aria-label="Send question"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-accent-strong text-on-dark hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <ArrowUp className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
      <p className="px-4 pb-3 text-[11px] leading-snug text-fg-subtle">
        AI answers can be wrong. Check the meeting page before you rely on a date or decision.
      </p>
    </section>
  );
}
