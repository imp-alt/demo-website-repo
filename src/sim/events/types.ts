/**
 * Typed simulation event — a discriminated union keyed by `type`.
 *
 * Downstream cards extend this union with their own event variants.
 * The base shape carries a `tick` field so every event is associated
 * with the simulation tick that produced it.
 */
export interface SimEventBase {
  readonly type: string;
  readonly tick: number;
}

/** Events emitted by the simulation. Extend with additional variants. */
export type SimEvent = SimEventBase;

/**
 * Typed simulation command — a discriminated union keyed by `type`.
 *
 * Commands represent player or system intents dispatched through the
 * CommandBus. Downstream cards extend this union with their own
 * command variants.
 */
export interface SimCommandBase {
  readonly type: string;
}

/** Commands dispatched through the CommandBus. Extend with additional variants. */
export type SimCommand = SimCommandBase;

/** Handler for a specific event type. */
export type EventHandler<T extends SimEvent = SimEvent> = (event: T) => void;

/** Handler for a specific command type. */
export type CommandHandler<T extends SimCommand = SimCommand> = (
  command: T
) => void;

/** Removes a previously registered subscription. */
export type Unsubscribe = () => void;

/**
 * Typed event bus interface.
 *
 * Subscribe to a specific event type, emit events, and unsubscribe.
 * Events are delivered synchronously in registration order.
 */
export interface EventBus<TEvent extends SimEvent = SimEvent> {
  /** Subscribe a handler for a specific event type. */
  subscribe<K extends TEvent["type"]>(
    type: K,
    handler: EventHandler<Extract<TEvent, { type: K }>>
  ): Unsubscribe;

  /** Emit an event to all handlers registered for its type. */
  emit(event: TEvent): void;

  /** Remove a specific handler for a type. */
  unsubscribe<K extends TEvent["type"]>(
    type: K,
    handler: EventHandler<Extract<TEvent, { type: K }>>
  ): void;
}

/**
 * Typed command bus interface.
 *
 * Register a handler for a specific command type, dispatch commands,
 * and optionally chain middleware.
 */
export interface CommandBus<TCommand extends SimCommand = SimCommand> {
  /** Register a handler for a specific command type. */
  register<K extends TCommand["type"]>(
    type: K,
    handler: CommandHandler<Extract<TCommand, { type: K }>>
  ): Unsubscribe;

  /** Dispatch a command to its registered handler. */
  dispatch(command: TCommand): void;
}
