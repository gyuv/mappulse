/**
 * MCP over Streamable HTTP, served by the running app on 127.0.0.1 only.
 *
 * Security: loopback bind, a bearer token (constant-time compare), Host
 * header pinned to localhost (DNS-rebinding guard), and no CORS. Stateless:
 * each POST gets a fresh server + transport, which is the SDK's documented
 * stateless pattern and means no session state can leak between clients.
 */
import crypto from "crypto";
import http from "http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpServer, type McpBackend } from "./tools";

export interface McpHttpHandle {
  port: number;
  url: string;
  close(): Promise<void>;
}

function tokenMatches(header: string | undefined, token: string): boolean {
  const m = header?.match(/^Bearer\s+(.+)$/i);
  if (!m) return false;
  const a = Buffer.from(m[1]!.trim());
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function readBody(req: http.IncomingMessage, limit = 1024 * 1024): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("Request body too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf-8");
      try {
        resolve(text ? JSON.parse(text) : undefined);
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function send(res: http.ServerResponse, status: number, message: string): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }));
}

export function startMcpHttpServer(
  backend: () => McpBackend,
  o: { port: number; token: string; onError?: (err: unknown) => void }
): Promise<McpHttpHandle> {
  const allowedHosts = new Set([`127.0.0.1:${o.port}`, `localhost:${o.port}`]);
  const server = http.createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== "/mcp") return send(res, 404, "Not found — the endpoint is /mcp");
      if (!allowedHosts.has(req.headers.host ?? "")) return send(res, 403, "Forbidden host");
      if (!tokenMatches(req.headers.authorization, o.token))
        return send(res, 401, "Missing or wrong bearer token (Settings → Plugins → MCP)");
      if (req.method !== "POST") return send(res, 405, "Stateless server: only POST is supported");

      let body: unknown;
      try {
        body = await readBody(req);
      } catch (err) {
        return send(res, 400, err instanceof Error ? err.message : "Bad request");
      }
      const mcp = createMcpServer(backend());
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on("close", () => {
        void transport.close();
        void mcp.close();
      });
      try {
        await mcp.connect(transport);
        await transport.handleRequest(req, res, body);
      } catch (err) {
        o.onError?.(err);
        if (!res.headersSent) send(res, 500, "Internal error");
      }
    })();
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(o.port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve({
        port: o.port,
        url: `http://127.0.0.1:${o.port}/mcp`,
        close: () =>
          new Promise<void>((r) => {
            server.closeAllConnections?.();
            server.close(() => r());
          }),
      });
    });
  });
}
