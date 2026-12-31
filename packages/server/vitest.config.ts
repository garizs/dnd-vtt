import { defineConfig } from 'vitest/config';

// A test opens real tables, and a table writes its copies in threads of its own. The usual five seconds
// would measure how busy the machine is. What must be fast is measured by the test itself.
export default defineConfig({ test: { testTimeout: 60_000, hookTimeout: 60_000 } });
