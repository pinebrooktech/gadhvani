export interface Turn {
  id: number;
  source: string;
  reply: string;
  done: boolean;
}

export type ConversationEvent =
  | { type: 'source'; text: string }
  | { type: 'translation'; text: string }
  | { type: 'turnComplete' };

let nextId = 0;

/** Fold one interpreter event into the conversation. */
export function addToConversation(turns: Turn[], event: ConversationEvent): Turn[] {
  const last = turns.at(-1);
  const open = last && !last.done ? last : null;

  if (event.type === 'turnComplete') {
    return open ? [...turns.slice(0, -1), { ...open, done: true }] : turns;
  }
  // Words heard after a reply has begun belong to the next thing said.
  if (!open || (event.type === 'source' && open.reply)) {
    const turn: Turn = { id: nextId++, source: '', reply: '', done: false };
    const earlier = open ? [...turns.slice(0, -1), { ...open, done: true }] : turns;
    return addToConversation([...earlier, turn], event);
  }
  const updated =
    event.type === 'source'
      ? { ...open, source: open.source + event.text }
      : { ...open, reply: open.reply + event.text };
  return [...turns.slice(0, -1), updated];
}
