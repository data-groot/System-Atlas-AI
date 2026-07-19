import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';

/**
 * Global Ask Atlas state: the side panel, the shared conversation, and the
 * UI context (which source / tab / selection the user is looking at) that is
 * sent with every question so "this endpoint" resolves correctly.
 */
const AtlasCtx = createContext(null);

export function AtlasProvider({ children }) {
  const [open, setOpen] = useState(false);
  const [context, setContextState] = useState(null); // {scope, label, detail, suggestions[]}
  const [conversation, setConversation] = useState([]); // oldest → newest
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [draft, setDraft] = useState('');
  const contextRef = useRef(null);

  const setContext = useCallback((ctx) => {
    contextRef.current = ctx;
    setContextState(ctx);
  }, []);

  const ask = useCallback(async (question) => {
    const q = String(question || '').trim();
    if (!q) return null;
    setBusy(true);
    setError(null);
    try {
      const ctx = contextRef.current;
      const history = conversation.slice(-6).map((t) => ({ question: t.question, answer: t.answer }));
      const payload = ctx ? { scope: ctx.scope || '', label: ctx.label || '', detail: ctx.detail || '' } : null;
      const result = await api.ask(q, history, payload);
      const turn = { question: q, askedAbout: ctx?.label || null, ...result };
      setConversation((c) => [...c, turn]);
      return turn;
    } catch (err) {
      setError(err.message);
      return null;
    } finally {
      setBusy(false);
    }
  }, [conversation]);

  /** Contextual entry point: set context, open the panel, optionally auto-ask. */
  const openWith = useCallback((ctx, question = null) => {
    if (ctx) setContext(ctx);
    setOpen(true);
    if (question) ask(question);
  }, [ask, setContext]);

  const value = useMemo(() => ({
    open, setOpen,
    context, setContext,
    conversation, setConversation,
    busy, error, setError,
    draft, setDraft,
    ask, openWith,
    clear: () => { setConversation([]); setError(null); },
  }), [open, context, conversation, busy, error, draft, ask, openWith, setContext]);

  return <AtlasCtx.Provider value={value}>{children}</AtlasCtx.Provider>;
}

export function useAtlas() {
  return useContext(AtlasCtx);
}
