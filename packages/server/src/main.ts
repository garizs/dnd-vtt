import { createApp } from './app.ts';

const port = Number(process.env.PORT ?? 8080);
const app = createApp();
await app.listen({ port, host: '0.0.0.0' });
console.log(`server: http://localhost:${port}/api/health`);
