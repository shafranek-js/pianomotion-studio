import { z } from "zod";

/**
 * Configure Zod v4 to run in jitless mode before any schema parses.
 * Under our strict Content-Security-Policy (without `unsafe-eval`), Zod's default
 * JIT capability probe invokes `Function("")`, which browsers report as a CSP
 * violation in DevTools even though Zod catches the error and falls back safely.
 */
z.config({ jitless: true });
