'use client';

import { useCallback, useEffect, useState } from 'react';
import { CornerDownRight, MessageSquare, Pencil, ThumbsUp, Trash2 } from 'lucide-react';
import { MAX_POST_LENGTH, POST_LOAD_ERROR, countPosts, timeAgo, type PostView } from '../../../../lib/discussion';

// Meeting discussion (team add-on, YA): under the meeting documents. Residents
// post about the meeting, reply to a post (one level), edit or delete their
// own posts, and mark posts helpful. Names come from each resident's profile.

const EYEBROW = 'text-xs font-semibold uppercase tracking-[0.17em] text-accent';
const TEXTAREA =
  'block w-full resize-y rounded-lg border border-line-strong bg-surface px-3 py-2.5 text-sm text-fg placeholder:text-fg-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30';
const PRIMARY =
  'inline-flex min-h-9 items-center justify-center rounded-md bg-accent-strong px-4 text-sm font-semibold text-on-dark hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60';
const QUIET = 'inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs font-semibold text-fg-muted hover:bg-raised hover:text-fg';

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; posts: PostView[] };

function token() {
  try {
    return localStorage.getItem('access_token') ?? '';
  } catch {
    return '';
  }
}

function Avatar({ name, src }: { name: string; src: string | null }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" className="h-8 w-8 shrink-0 rounded-full border border-line object-cover" />
  ) : (
    <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent-wash text-xs font-semibold text-accent-strong">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function Composer({
  label,
  placeholder,
  initial = '',
  submitLabel,
  onSubmit,
  onCancel,
  autoFocus,
}: {
  label: string;
  placeholder: string;
  initial?: string;
  submitLabel: string;
  onSubmit: (text: string) => Promise<boolean>;
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState(initial);
  const [saving, setSaving] = useState(false);
  const trimmed = text.trim();

  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (!trimmed || saving) return;
        setSaving(true);
        const ok = await onSubmit(trimmed);
        setSaving(false);
        if (ok) setText('');
      }}
      className="flex flex-col gap-2"
    >
      <textarea
        aria-label={label}
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={MAX_POST_LENGTH}
        rows={3}
        placeholder={placeholder}
        autoFocus={autoFocus}
        className={TEXTAREA}
      />
      <div className="flex items-center justify-end gap-2">
        <span className="mr-auto text-xs text-fg-subtle">
          {text.length}/{MAX_POST_LENGTH}
        </span>
        {onCancel ? (
          <button type="button" onClick={onCancel} className="min-h-9 rounded-md px-3 text-sm font-semibold text-fg-muted hover:bg-raised">
            Cancel
          </button>
        ) : null}
        <button type="submit" disabled={!trimmed || saving} className={PRIMARY}>
          {saving ? 'Saving…' : submitLabel}
        </button>
      </div>
    </form>
  );
}

function Post({
  post,
  isReply,
  replyingTo,
  setReplyingTo,
  act,
}: {
  post: PostView;
  isReply: boolean;
  replyingTo: number | null;
  setReplyingTo: (id: number | null) => void;
  act: (method: string, path: string, body?: unknown) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);

  if (post.deleted) {
    return <p className="rounded-lg border border-dashed border-line px-3 py-2 text-sm italic text-fg-muted">This post was deleted.</p>;
  }
  const author = post.author!;

  return (
    <article className="flex gap-3" aria-label={`Post by ${author.name}`}>
      <Avatar name={author.name} src={author.avatar_url} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-semibold text-fg">{author.name}</span>
          {post.mine ? <span className="rounded bg-accent-wash px-1.5 text-[11px] font-semibold text-accent-strong">You</span> : null}
          <time dateTime={post.created_at} className="text-xs text-fg-subtle">
            {timeAgo(post.created_at)}
          </time>
          {post.edited ? <span className="text-xs text-fg-subtle">(edited)</span> : null}
        </p>

        {editing ? (
          <div className="mt-2">
            <Composer
              label="Edit your post"
              placeholder=""
              initial={post.body ?? ''}
              submitLabel="Save"
              autoFocus
              onCancel={() => setEditing(false)}
              onSubmit={async (text) => {
                const ok = await act('PATCH', `/${post.post_id}`, { body: text });
                if (ok) setEditing(false);
                return ok;
              }}
            />
          </div>
        ) : (
          <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-fg">{post.body}</p>
        )}

        {!editing ? (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => act(post.liked ? 'DELETE' : 'PUT', `/${post.post_id}/like`)}
              aria-pressed={post.liked}
              className={`${QUIET} ${post.liked ? 'text-accent-strong' : ''}`}
            >
              <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" fill={post.liked ? 'currentColor' : 'none'} />
              Helpful{post.likes > 0 ? ` · ${post.likes}` : ''}
            </button>
            {!isReply ? (
              <button type="button" onClick={() => setReplyingTo(replyingTo === post.post_id ? null : post.post_id)} className={QUIET}>
                <CornerDownRight className="h-3.5 w-3.5" aria-hidden="true" />
                Reply
              </button>
            ) : null}
            {post.mine ? (
              <>
                <button type="button" onClick={() => setEditing(true)} className={QUIET}>
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('Delete this post?')) void act('DELETE', `/${post.post_id}`);
                  }}
                  className={`${QUIET} hover:text-danger-soft`}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Delete
                </button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}

export default function MeetingDiscussion({ meetingId }: { meetingId: number }) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [error, setError] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<number | null>(null);
  const base = `/api/meetings/${meetingId}/posts`;

  useEffect(() => {
    let cancelled = false;
    fetch(base, { headers: { Authorization: `Bearer ${token()}` }, cache: 'no-store' })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (cancelled) return;
        if (res.ok && Array.isArray(data?.posts)) setLoad({ status: 'ready', posts: data.posts });
        else setLoad({ status: 'error' });
      })
      .catch(() => !cancelled && setLoad({ status: 'error' }));
    return () => {
      cancelled = true;
    };
  }, [base]);

  // Every change answers with the whole discussion, so the list is always current.
  const act = useCallback(
    async (method: string, path: string, body?: unknown) => {
      setError(null);
      try {
        const res = await fetch(`${base}${path}`, {
          method,
          headers: { Authorization: `Bearer ${token()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        });
        const data = await res.json().catch(() => null);
        if (res.ok && Array.isArray(data?.posts)) {
          setLoad({ status: 'ready', posts: data.posts });
          return true;
        }
        setError(typeof data?.error === 'string' ? data.error : 'That could not be saved. Please try again.');
      } catch {
        setError('That could not be saved. Please try again.');
      }
      return false;
    },
    [base],
  );

  const count = load.status === 'ready' ? countPosts(load.posts) : 0;

  return (
    <section aria-labelledby="discussion-heading" data-testid="meeting-discussion">
      <div className="mt-10 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className={EYEBROW}>Residents</p>
          <h2 id="discussion-heading" className="mt-2 font-display text-3xl font-normal leading-tight tracking-tight">
            Discussion
          </h2>
        </div>
        {load.status === 'ready' ? (
          <p className="text-sm text-fg-muted">
            {count} {count === 1 ? 'comment' : 'comments'}
          </p>
        ) : null}
      </div>

      <div className="mt-4 rounded-xl border border-line bg-card p-5">
        <Composer
          label="Share your thoughts on this meeting"
          placeholder="Share your thoughts on this meeting. Be respectful; other residents will see your username."
          submitLabel="Post"
          onSubmit={(text) => act('POST', '', { body: text })}
        />
        {error ? (
          <p role="alert" className="mt-2 text-sm text-danger-soft">
            {error}
          </p>
        ) : null}

        <div className="mt-5 border-t border-line pt-5" aria-live="polite">
          {load.status === 'loading' ? (
            <p className="text-sm text-fg-muted">Loading the discussion…</p>
          ) : load.status === 'error' ? (
            <p className="text-sm text-danger-soft">{POST_LOAD_ERROR}</p>
          ) : load.posts.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-fg-muted">
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              No comments yet. Start the conversation.
            </p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-6 p-0">
              {load.posts.map((post) => (
                <li key={post.post_id}>
                  <Post post={post} isReply={false} replyingTo={replyingTo} setReplyingTo={setReplyingTo} act={act} />
                  {post.replies.length > 0 || replyingTo === post.post_id ? (
                    <div className="ml-11 mt-3 flex flex-col gap-4 border-l-2 border-line pl-4">
                      {post.replies.map((r) => (
                        <Post key={r.post_id} post={r} isReply replyingTo={replyingTo} setReplyingTo={setReplyingTo} act={act} />
                      ))}
                      {replyingTo === post.post_id ? (
                        <Composer
                          label={`Reply to ${post.author?.name ?? 'this post'}`}
                          placeholder="Write a reply"
                          submitLabel="Reply"
                          autoFocus
                          onCancel={() => setReplyingTo(null)}
                          onSubmit={async (text) => {
                            const ok = await act('POST', '', { body: text, parent_post_id: post.post_id });
                            if (ok) setReplyingTo(null);
                            return ok;
                          }}
                        />
                      ) : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
