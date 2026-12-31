import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

// Every copy of a campaign is written by a thread of its own, and a thread loads its modules anew.
// Node keeps what it has compiled, and a test with a real table takes half the time.
process.env.NODE_COMPILE_CACHE ??= join(tmpdir(), 'vtt-node-cache');

export default defineConfig({
  test: {
    projects: ['packages/shared', 'packages/server', 'packages/web', 'packages/desktop', 'spikes'],
  },
});
