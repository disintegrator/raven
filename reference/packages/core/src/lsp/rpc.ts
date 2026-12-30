// JSON-RPC 2.0 with the Language Server Protocol's framing: a Content-Length header, a blank line,
// then that many bytes of JSON. Requests go both ways: the server asks the client things too.
import type { Readable, Writable } from 'node:stream';

export class RpcError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
  }
}

export const METHOD_NOT_FOUND = -32601;
/** A message larger than this is not a lookup answer; reading on would only exhaust memory. */
const MAX_MESSAGE_BYTES = 256 * 1024 * 1024;
const MAX_HEADER_BYTES = 16 * 1024;

export interface RpcHandlers {
  /** A request from the other side: the returned value is the answer, a thrown RpcError the refusal. */
  request(method: string, params: unknown): unknown;
  notification(method: string, params: unknown): void;
  /**
   * The stream ended or broke: nothing more will arrive. Requests still waiting are left for the owner
   * to reject with close(), since the owner may learn a better reason (how the process exited).
   */
  broken(reason: string): void;
}

interface Waiting {
  resolve(value: unknown): void;
  reject(err: Error): void;
}

interface Message {
  id?: number | string | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string };
}

export class Connection {
  private readonly output: Writable;
  private readonly handlers: RpcHandlers;
  private readonly waiting = new Map<number, Waiting>();
  private chunks: Buffer[] = [];
  private size = 0;
  /** Bytes of header and of header plus body for the message being read; -1 until its header is in. */
  private headerLen = -1;
  private need = -1;
  private nextId = 1;
  private reason: string | undefined;

  constructor(input: Readable, output: Writable, handlers: RpcHandlers) {
    this.output = output;
    this.handlers = handlers;
    input.on('data', (chunk: Buffer) => this.read(chunk));
    input.on('end', () => this.broke('the server closed its output'));
    input.on('error', (err: Error) => this.broke(`reading from the server failed: ${err.message}`));
    // The server may exit while a message is on its way to it.
    output.on('error', (err: Error) => this.broke(`writing to the server failed: ${err.message}`));
  }

  get closed(): boolean {
    return this.reason !== undefined;
  }

  /** Asks and waits for the answer. Aborting tells the server to stop working on it. */
  request<T>(method: string, params: unknown, signal?: AbortSignal): Promise<T> {
    if (this.reason !== undefined) return Promise.reject(new Error(this.reason));
    if (this.isBroken) return Promise.reject(new Error('the server is no longer there'));
    if (signal?.aborted) return Promise.reject(new Error(`${method} was cancelled`));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        if (!this.waiting.delete(id)) return;
        this.write({ jsonrpc: '2.0', method: '$/cancelRequest', params: { id } });
        reject(new Error(`${method} was cancelled`));
      };
      signal?.addEventListener('abort', abort, { once: true });
      const done = () => signal?.removeEventListener('abort', abort);
      this.waiting.set(id, {
        resolve: (value) => (done(), resolve(value as T)),
        reject: (err) => (done(), reject(err)),
      });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    if (this.reason === undefined) this.write({ jsonrpc: '2.0', method, params });
  }

  /** Stops reading and rejects everything waiting. Safe to call more than once. */
  close(reason: string): void {
    if (this.reason !== undefined) return;
    this.reason = reason;
    const waiting = [...this.waiting.values()];
    this.waiting.clear();
    for (const w of waiting) w.reject(new Error(reason));
    this.chunks = [];
    this.size = 0;
  }

  private isBroken = false;
  private broke(reason: string): void {
    if (this.isBroken || this.reason !== undefined) return;
    this.isBroken = true;
    this.handlers.broken(reason);
  }

  private write(message: unknown): void {
    const body = Buffer.from(JSON.stringify(message), 'utf8');
    try {
      this.output.write(Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body]));
    } catch (err) {
      this.broke(`writing to the server failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private joined(): Buffer {
    const all = this.chunks.length === 1 ? this.chunks[0]! : Buffer.concat(this.chunks, this.size);
    this.chunks = [all];
    return all;
  }

  /** What arrived cannot be read as messages: nothing after it can be trusted either. */
  private garbled(reason: string): void {
    this.chunks = [];
    this.size = 0;
    this.broke(reason);
  }

  private read(chunk: Buffer): void {
    if (this.reason !== undefined || this.isBroken) return;
    this.chunks.push(chunk);
    this.size += chunk.length;
    for (;;) {
      if (this.need < 0) {
        const all = this.joined();
        const end = all.indexOf('\r\n\r\n');
        if (end < 0) {
          if (all.length > MAX_HEADER_BYTES) this.garbled('the server sent something that is not the language server protocol');
          return;
        }
        const length = /^content-length:\s*(\d+)\s*$/im.exec(all.subarray(0, end).toString('ascii'));
        if (!length || Number(length[1]) > MAX_MESSAGE_BYTES) {
          this.garbled(length ? 'the server sent a message too large to read' : 'the server sent a message without a length');
          return;
        }
        this.headerLen = end + 4;
        this.need = this.headerLen + Number(length[1]);
      }
      // The body is joined once, when all of it has arrived, however many chunks it came in.
      if (this.size < this.need) return;
      const all = this.joined();
      const body = all.subarray(this.headerLen, this.need);
      const rest = all.subarray(this.need);
      this.chunks = rest.length ? [rest] : [];
      this.size = rest.length;
      this.need = -1;
      let message: Message;
      try {
        message = JSON.parse(body.toString('utf8')) as Message;
      } catch {
        this.garbled('the server sent a message that is not JSON');
        return;
      }
      this.dispatch(message);
      if (this.reason !== undefined || this.isBroken) return;
    }
  }

  private dispatch(message: Message): void {
    if (typeof message.method === 'string') {
      if (message.id === undefined || message.id === null) {
        try {
          this.handlers.notification(message.method, message.params);
        } catch {
          // A notification has no answer; a handler that fails must not take the connection down.
        }
        return;
      }
      const id = message.id;
      Promise.resolve()
        .then(() => this.handlers.request(message.method!, message.params))
        .then(
          (result) => this.write({ jsonrpc: '2.0', id, result: result ?? null }),
          (err: unknown) => this.write({ jsonrpc: '2.0', id, error: { code: err instanceof RpcError ? err.code : -32603, message: err instanceof Error ? err.message : String(err) } }),
        );
      return;
    }
    if (typeof message.id !== 'number') return;
    const waiting = this.waiting.get(message.id);
    if (!waiting) return; // cancelled, or an answer nobody asked for
    this.waiting.delete(message.id);
    if (message.error) waiting.reject(new RpcError(message.error.code ?? -32603, message.error.message ?? 'the server refused the request'));
    else waiting.resolve(message.result);
  }
}
