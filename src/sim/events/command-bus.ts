import {
  type CommandHandler,
  type CommandBus,
  type SimCommand,
  type Unsubscribe,
} from "./types.js";

/** Middleware that wraps command dispatch. */
export type CommandMiddleware = (
  command: SimCommand,
  next: (command: SimCommand) => void
) => void;

/**
 * Typed command bus implementation.
 *
 * Maintains a map from command type to handler. Supports an optional
 * middleware chain that wraps every dispatch. Handlers are invoked
 * synchronously.
 */
export class TypedCommandBus<
  TCommand extends SimCommand = SimCommand,
> implements CommandBus<TCommand> {
  private _handlers: Map<string, CommandHandler<TCommand>>;
  private _middleware: CommandMiddleware[];

  constructor(middleware: CommandMiddleware[] = []) {
    this._handlers = new Map();
    this._middleware = [...middleware];
  }

  register<K extends TCommand["type"]>(
    type: K,
    handler: CommandHandler<Extract<TCommand, { type: K }>>
  ): Unsubscribe {
    this._handlers.set(type as string, handler as CommandHandler<TCommand>);

    return () => {
      this._handlers.delete(type as string);
    };
  }

  dispatch(command: TCommand): void {
    const handler = this._handlers.get(command.type as string);
    if (!handler) {
      return;
    }

    if (this._middleware.length === 0) {
      handler(command);
      return;
    }

    // Build middleware chain: last middleware wraps the handler,
    // first middleware wraps the second, etc.
    let next = (cmd: SimCommand) => {
      handler(cmd as TCommand);
    };

    for (let i = this._middleware.length - 1; i >= 0; i--) {
      const mw = this._middleware[i];
      const inner = next;
      next = (cmd: SimCommand) => mw(cmd, inner);
    }

    next(command);
  }
}
