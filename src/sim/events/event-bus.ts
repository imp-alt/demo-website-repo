import {
  type EventHandler,
  type EventBus,
  type SimEvent,
  type Unsubscribe,
} from "./types.js";

/**
 * Typed event bus implementation.
 *
 * Maintains a map from event type to a set of handlers. Handlers are
 * invoked synchronously in registration order. Unsubscribe is safe to
 * call multiple times.
 */
export class TypedEventBus<
  TEvent extends SimEvent = SimEvent,
> implements EventBus<TEvent> {
  private _handlers: Map<string, Set<EventHandler<TEvent>>>;

  constructor() {
    this._handlers = new Map();
  }

  subscribe<K extends TEvent["type"]>(
    type: K,
    handler: EventHandler<Extract<TEvent, { type: K }>>
  ): Unsubscribe {
    let set = this._handlers.get(type as string);
    if (!set) {
      set = new Set();
      this._handlers.set(type as string, set);
    }
    set.add(handler as EventHandler<TEvent>);

    return () => {
      const s = this._handlers.get(type as string);
      if (s) {
        s.delete(handler as EventHandler<TEvent>);
        if (s.size === 0) {
          this._handlers.delete(type as string);
        }
      }
    };
  }

  emit(event: TEvent): void {
    const set = this._handlers.get(event.type as string);
    if (set) {
      for (const handler of set) {
        handler(event);
      }
    }
  }

  unsubscribe<K extends TEvent["type"]>(
    type: K,
    handler: EventHandler<Extract<TEvent, { type: K }>>
  ): void {
    const set = this._handlers.get(type as string);
    if (set) {
      set.delete(handler as EventHandler<TEvent>);
      if (set.size === 0) {
        this._handlers.delete(type as string);
      }
    }
  }
}
